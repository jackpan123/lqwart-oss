import 'server-only';

import { requestHash, stableStringify } from '@/platform/kernel/ids';
import { pinTierParams } from '@/platform/kernel/tier-pins';
import { and, desc, eq, inArray, isNull } from 'drizzle-orm';

import { db } from '@/core/db';
import {
  directorCanvasDocument,
  directorCanvasExecution,
  directorStory,
  job,
  mediaAsset,
} from '@/config/db/schema';
import { resolveCreationForm } from '@/config/tools';
import {
  CanvasDocument,
  CanvasExecuteInput,
  CanvasSaveInput,
  type CanvasExecution,
  type CanvasSnapshot,
} from '@/shared/contracts/director-canvas';
import { getUuid, md5 } from '@/shared/lib/hash';
import {
  submitJob,
  type SubmitJobParams,
  type UpstreamResponse,
} from '@/shared/lib/platform-client';

import { getCreditSummary } from './credit';
import {
  assertCanvasOwnedReferences,
  initialCanvasDocument,
  projectCanvasRelationships,
  readCanvasContext,
  type CanvasContext,
} from './director-canvas-context';
import {
  CanvasError,
  reviseCanvasInputs,
  validateCanvasGraph,
  type CanvasInputs,
} from './director-canvas-graph';
import { canvasFormPorts, compileCanvasInput } from './director-canvas-input';
import { hasActiveDirectorProduction } from './director-production-run';
import { canUserAccessOwner } from './user';

export { CanvasError } from './director-canvas-graph';
type CanvasRow = typeof directorCanvasDocument.$inferSelect;
type Receipt = typeof directorCanvasExecution.$inferSelect;
type BillingOwner = { ownerType: 'user' | 'organization'; ownerId: string };

async function lockStory(tx: any, userId: string, storyId: string) {
  const [story] = await tx
    .select({ id: directorStory.id })
    .from(directorStory)
    .where(
      and(
        eq(directorStory.id, storyId),
        eq(directorStory.userId, userId),
        isNull(directorStory.deletedAt)
      )
    )
    .for('update');
  if (!story) throw new CanvasError('Story not found', 'not_found');
}
async function readDocument(
  userId: string,
  storyId: string
): Promise<CanvasRow | undefined> {
  const [row] = await db()
    .select()
    .from(directorCanvasDocument)
    .where(
      and(
        eq(directorCanvasDocument.storyId, storyId),
        eq(directorCanvasDocument.userId, userId)
      )
    );
  return row;
}
async function ensureDocument(
  userId: string,
  context: CanvasContext
): Promise<CanvasRow> {
  const existing = await readDocument(userId, context.storyId);
  const seeded = initialCanvasDocument(context);
  if (
    existing &&
    seeded.nodes.every((n) => (existing.inputs as CanvasInputs)[n.id])
  )
    return existing;
  const document = initialCanvasDocument(context),
    inputs = reviseCanvasInputs(document, {});
  return db().transaction(async (tx: any) => {
    await lockStory(tx, userId, context.storyId);
    await tx
      .insert(directorCanvasDocument)
      .values({ storyId: context.storyId, userId, document, inputs })
      .onConflictDoNothing();
    const [row]: CanvasRow[] = await tx
      .select()
      .from(directorCanvasDocument)
      .where(eq(directorCanvasDocument.storyId, context.storyId))
      .for('update');
    const saved = CanvasDocument.parse(row.document);
    const known = row.inputs as CanvasInputs;
    const fresh = seeded.nodes.filter(
      (n) =>
        !known[n.id] &&
        !saved.nodes.some(
          (s) =>
            s.id === n.id ||
            (s.type === n.type &&
              'ref' in s &&
              'ref' in n &&
              stableStringify(s.ref) === stableStringify(n.ref))
        )
    );
    if (fresh.length && saved.nodes.length + fresh.length <= 500) {
      for (const node of fresh) {
        node.position = {
          x: (saved.nodes.length % 5) * 290,
          y: Math.floor(saved.nodes.length / 5) * 260,
        };
        saved.nodes.push(node);
      }
      const [updated] = await tx
        .update(directorCanvasDocument)
        .set({
          document: saved,
          inputs: reviseCanvasInputs(saved, known),
          revision: row.revision + 1,
          updatedAt: new Date(),
        })
        .where(eq(directorCanvasDocument.storyId, context.storyId))
        .returning();
      return updated;
    }
    return row;
  });
}
/** Join by the frozen owner/key as well as job_id: an accepted RPC may have timed out. */
async function recoverReceiptJob(receipt: Receipt) {
  const frozen = receipt.submission as SubmitJobParams;
  const [found] = await db()
    .select()
    .from(job)
    .where(
      and(
        eq(job.createdByUserId, receipt.userId),
        eq(job.ownerType, frozen.ownerType ?? 'user'),
        eq(job.ownerId, frozen.ownerId),
        eq(job.idempotencyKey, frozen.idempotencyKey)
      )
    )
    .limit(1);
  if (
    found &&
    (found.capability !== frozen.capability ||
      found.canonicalModelId !== frozen.canonicalModelId ||
      found.requestHash !==
        (await requestHash(
          pinTierParams(frozen.canonicalModelId, frozen.input)
        )))
  )
    throw new CanvasError(
      'The saved request key is associated with different job inputs',
      'conflict'
    );
  if (found && found.id !== receipt.jobId)
    await db()
      .update(directorCanvasExecution)
      .set({ jobId: found.id, error: null, acceptanceState: 'accepted' })
      .where(eq(directorCanvasExecution.id, receipt.id));
  return found;
}
async function executionHistory(
  userId: string,
  storyId: string
): Promise<CanvasExecution[]> {
  const receipts: Receipt[] = await db()
    .select()
    .from(directorCanvasExecution)
    .where(
      and(
        eq(directorCanvasExecution.userId, userId),
        eq(directorCanvasExecution.storyId, storyId)
      )
    )
    .orderBy(desc(directorCanvasExecution.createdAt))
    .limit(500);
  // Bounded history; only unknown accept outcomes require recovery queries.
  const recovered = await Promise.all(
    receipts.map((r) =>
      r.jobId ? Promise.resolve(null) : recoverReceiptJob(r)
    )
  );
  const ids = receipts.flatMap((r, i) =>
    r.jobId || recovered[i]?.id ? [r.jobId ?? recovered[i]!.id] : []
  );
  const jobs: { id: string; state: string; error: string | null }[] = ids.length
    ? await db()
        .select({ id: job.id, state: job.state, error: job.errorMessage })
        .from(job)
        .where(and(inArray(job.id, ids), eq(job.createdByUserId, userId)))
    : [];
  const assets: { id: string; jobId: string | null }[] = ids.length
    ? await db()
        .select({ id: mediaAsset.id, jobId: mediaAsset.jobId })
        .from(mediaAsset)
        .where(
          and(inArray(mediaAsset.jobId, ids), eq(mediaAsset.state, 'STORED'))
        )
    : [];
  return receipts.map((r, i) => {
    const jobId = r.jobId ?? recovered[i]?.id ?? null,
      found = jobs.find((j) => j.id === jobId);
    return {
      id: r.id,
      nodeId: r.nodeId,
      inputRevision: r.inputRevision,
      requestKey: r.requestKey,
      jobId,
      state:
        found?.state ??
        (r.acceptanceState === 'unknown'
          ? 'UNKNOWN'
          : r.acceptanceState === 'rejected'
            ? 'NOT_ACCEPTED'
            : 'SUBMITTING'),
      resourceIds: assets
        .filter((a) => a.jobId === jobId)
        .map((a) => `asset:${a.id}`),
      createdAt: r.createdAt.getTime(),
      error: found ? found.error : r.error,
    };
  });
}
export async function getDirectorCanvas(
  userId: string,
  storyId: string
): Promise<CanvasSnapshot> {
  const context = await readCanvasContext(userId, storyId),
    row = await ensureDocument(userId, context);
  const document = CanvasDocument.parse(row.document);
  const inputs: CanvasSnapshot['inputs'] = {};
  await Promise.all(
    document.nodes.map(async (node) => {
      if (node.type !== 'asset' || !node.data.form) return;
      const form = await resolveCreationForm(node.data.form.formId);
      if (!form) {
        inputs[node.id] = {
          values: node.data.form.values,
          ports: [],
          error: 'This creation form is not available',
        };
        return;
      }
      const ports = canvasFormPorts(form);
      try {
        inputs[node.id] = {
          values: compileCanvasInput(document, node, form, context, false),
          ports,
          error: null,
        };
      } catch (error) {
        inputs[node.id] = {
          values: node.data.form.values,
          ports,
          error:
            error instanceof Error
              ? error.message
              : 'Input connection is invalid',
        };
      }
    })
  );
  return {
    document: projectCanvasRelationships(
      CanvasDocument.parse(row.document),
      context
    ),
    revision: row.revision,
    executions: await executionHistory(userId, storyId),
    inputs,
  };
}

export async function saveDirectorCanvas(
  userId: string,
  storyId: string,
  raw: unknown
): Promise<CanvasSnapshot> {
  const parsed = CanvasSaveInput.safeParse(raw);
  if (!parsed.success) throw new CanvasError('Invalid canvas save request');
  const document = validateCanvasGraph(parsed.data.document),
    context = await readCanvasContext(userId, storyId);
  assertCanvasOwnedReferences(document, context);
  for (const node of document.nodes) {
    if (node.type !== 'asset' || !node.data.form) continue;
    const links = document.edges.filter((e) => e.target === node.id);
    if (!links.length) continue;
    const form = await resolveCreationForm(node.data.form.formId);
    if (!form)
      throw new CanvasError(
        'Choose an available creation form before connecting inputs'
      );
    const ports = canvasFormPorts(form);
    if (links.some((e) => !ports.includes(e.targetHandle)))
      throw new CanvasError(
        'The selected form does not support this input connection'
      );
    if (
      links.filter((e) => e.targetHandle === 'reference').length >
      (form.referenceImages?.max ?? 0)
    )
      throw new CanvasError('Too many image references for the selected model');
  }
  await ensureDocument(userId, context);
  await db().transaction(async (tx: any) => {
    await lockStory(tx, userId, storyId);
    const [row]: CanvasRow[] = await tx
      .select()
      .from(directorCanvasDocument)
      .where(eq(directorCanvasDocument.storyId, storyId))
      .for('update');
    if (row.revision !== parsed.data.expectedRevision)
      throw new CanvasError(
        'The canvas changed in another tab. Keep your local draft and reload the saved version before applying it.',
        'conflict'
      );
    const previous = CanvasDocument.parse(row.document);
    for (const node of document.nodes) {
      const before = previous.nodes.find((n) => n.id === node.id);
      if (
        before &&
        (before.type !== node.type ||
          (node.type !== 'asset' &&
            node.type !== 'text' &&
            stableStringify('ref' in before ? before.ref : null) !==
              stableStringify(node.ref)))
      )
        throw new CanvasError(
          'An existing node keeps its business identity. Add a new node for a different object.'
        );
    }
    const inputs = reviseCanvasInputs(document, row.inputs as CanvasInputs);
    await tx
      .update(directorCanvasDocument)
      .set({
        document,
        inputs,
        revision: row.revision + 1,
        updatedAt: new Date(),
      })
      .where(eq(directorCanvasDocument.storyId, storyId));
  });
  return getDirectorCanvas(userId, storyId);
}

/** Freeze before any RPC. Repeated requests always return the same immutable receipt. */
export async function prepareDirectorCanvasExecution(
  userId: string,
  storyId: string,
  raw: unknown,
  owner: BillingOwner
): Promise<Receipt> {
  const parsed = CanvasExecuteInput.safeParse(raw);
  if (!parsed.success)
    throw new CanvasError('Invalid canvas execution request');
  const request = parsed.data;
  const [prior] = await db()
    .select()
    .from(directorCanvasExecution)
    .where(
      and(
        eq(directorCanvasExecution.userId, userId),
        eq(directorCanvasExecution.storyId, storyId),
        eq(directorCanvasExecution.nodeId, request.nodeId),
        eq(directorCanvasExecution.requestKey, request.requestKey)
      )
    );
  if (prior) {
    if (prior.inputRevision !== request.expectedInputRevision)
      throw new CanvasError(
        'This request key belongs to a different input revision',
        'conflict'
      );
    // Access is rechecked even for a previously accepted receipt.
    await readCanvasContext(userId, storyId);
    return prior;
  }
  const context = await readCanvasContext(userId, storyId),
    row = await ensureDocument(userId, context);
  const document = validateCanvasGraph(row.document),
    node = document.nodes.find((n) => n.id === request.nodeId);
  if (!node || node.type !== 'asset' || !node.data.form)
    throw new CanvasError(
      'Save a media node and choose its creation form first'
    );
  if (node.inputRevision !== request.expectedInputRevision)
    throw new CanvasError(
      'The node inputs changed. Save and review the current inputs before generating.',
      'conflict'
    );
  assertCanvasOwnedReferences(document, context);
  const form = await resolveCreationForm(node.data.form.formId);
  if (!form) throw new CanvasError('This creation form is not available');
  const input = compileCanvasInput(document, node, form, context);
  const availableCredits =
    form.model === 'auto'
      ? (await getCreditSummary(owner)).availableCredits
      : undefined;
  const route = form.resolve(input, { availableCredits });
  if (route.capability.split('.')[0] !== node.data.mediaKind)
    throw new CanvasError(
      'The creation form output does not match the node media kind'
    );
  const executionId = `cxe_${getUuid()}`;
  const resolvedInput = route.input as Record<string, unknown>;
  resolvedInput.toolParams = {
    ...(resolvedInput.toolParams as Record<string, unknown> | undefined),
    directorStoryId: storyId,
    directorCanvasNodeId: node.id,
    directorCanvasInputRevision: node.inputRevision,
    directorCanvasExecutionId: executionId,
  };
  const submission: SubmitJobParams = {
    ...owner,
    createdByUserId: userId,
    idempotencyKey: `canvas:${executionId}`,
    capability: route.capability,
    canonicalModelId: route.canonicalModelId,
    input: resolvedInput,
    tool: form.tool,
    ...(form.deadlineMs ? { deadlineMs: form.deadlineMs } : {}),
  };
  return db().transaction(async (tx: any) => {
    await lockStory(tx, userId, storyId);
    const [current]: CanvasRow[] = await tx
      .select()
      .from(directorCanvasDocument)
      .where(eq(directorCanvasDocument.storyId, storyId))
      .for('update');
    const [existing]: Receipt[] = await tx
      .select()
      .from(directorCanvasExecution)
      .where(
        and(
          eq(directorCanvasExecution.storyId, storyId),
          eq(directorCanvasExecution.nodeId, request.nodeId),
          eq(directorCanvasExecution.requestKey, request.requestKey)
        )
      );
    if (existing) {
      if (existing.inputRevision !== request.expectedInputRevision)
        throw new CanvasError(
          'Request key belongs to another input revision',
          'conflict'
        );
      return existing;
    }
    const currentInput = (current.inputs as CanvasInputs)[node.id];
    if (
      !CanvasDocument.parse(current.document).nodes.some(
        (n) => n.id === node.id
      ) ||
      currentInput?.revision !== request.expectedInputRevision ||
      currentInput.fingerprint !==
        (row.inputs as CanvasInputs)[node.id]?.fingerprint
    )
      throw new CanvasError(
        'Node inputs changed while preparing generation',
        'conflict'
      );
    const [receipt] = await tx
      .insert(directorCanvasExecution)
      .values({
        id: executionId,
        storyId,
        userId,
        nodeId: node.id,
        inputRevision: node.inputRevision,
        requestKey: request.requestKey,
        inputHash: md5(stableStringify(submission)),
        submission,
      })
      .returning();
    return receipt;
  });
}

/** RPC uncertainty leaves the receipt retryable with the same owner, payload and key. */
export async function submitDirectorCanvasExecution(
  userId: string,
  storyId: string,
  raw: unknown,
  owner: BillingOwner
): Promise<{
  upstream: UpstreamResponse;
  nodeId: string;
  inputRevision: number;
}> {
  const receipt = await prepareDirectorCanvasExecution(
    userId,
    storyId,
    raw,
    owner
  );
  const recovered = await recoverReceiptJob(receipt);
  if (recovered)
    return {
      upstream: {
        status: 200,
        body: { jobId: recovered.id, state: recovered.state },
      },
      nodeId: receipt.nodeId,
      inputRevision: receipt.inputRevision,
    };
  if (await hasActiveDirectorProduction(userId, storyId))
    throw new CanvasError(
      'Stop the active production run before generating manually.',
      'conflict'
    );
  // An unaccepted old receipt cannot silently submit after the user changed inputs.
  const document = await readDocument(userId, storyId);
  const node =
    document &&
    CanvasDocument.parse(document.document).nodes.find(
      (n) => n.id === receipt.nodeId
    );
  if (!node || node.inputRevision !== receipt.inputRevision)
    throw new CanvasError(
      'These inputs have changed. The original request has not been accepted; review the current node before generating.',
      'conflict'
    );
  // Recheck owned inputs immediately before admission, including retries after a failed RPC.
  const context = await readCanvasContext(userId, storyId);
  const frozen = receipt.submission as SubmitJobParams;
  if (
    !(await canUserAccessOwner(userId, {
      ownerType: frozen.ownerType ?? 'user',
      ownerId: frozen.ownerId,
    }))
  )
    throw new CanvasError(
      'You no longer have access to this request’s billing workspace. Start a new candidate in an available workspace.',
      'conflict'
    );
  const { canvasInputUrls } = await import('./director-canvas-input');
  for (const url of canvasInputUrls(frozen.input))
    if (!context.allowedUrls.has(url))
      throw new CanvasError(
        'A frozen source is no longer available in this story'
      );
  let upstream: UpstreamResponse;
  try {
    upstream = await submitJob(frozen);
  } catch (error) {
    await db()
      .update(directorCanvasExecution)
      .set({
        acceptanceState: 'unknown',
        error:
          'Acceptance is unknown. Retry this same request to recover its job.',
      })
      .where(eq(directorCanvasExecution.id, receipt.id));
    throw error;
  }
  const jobId = (upstream.body as { jobId?: unknown } | null)?.jobId;
  const successStatus = upstream.status === 200 || upstream.status === 202;
  const validIdentity =
    typeof jobId === 'string' &&
    jobId.length > 0 &&
    typeof (upstream.body as { state?: unknown } | null)?.state === 'string';
  const unknown = upstream.status >= 500 || (successStatus && !validIdentity);
  if (successStatus && validIdentity)
    await db()
      .update(directorCanvasExecution)
      .set({ jobId, error: null, acceptanceState: 'accepted' })
      .where(eq(directorCanvasExecution.id, receipt.id));
  else
    await db()
      .update(directorCanvasExecution)
      .set({
        acceptanceState: unknown ? 'unknown' : 'rejected',
        error: unknown
          ? 'Acceptance is unknown. Retry this same request to recover its job.'
          : `Submission was not accepted (${upstream.status}). Retry uses the original request.`,
      })
      .where(eq(directorCanvasExecution.id, receipt.id));
  if (successStatus && !validIdentity)
    throw new Error(
      'Could not confirm the accepted job identity. Retry the same request.'
    );
  if (
    upstream.status === 409 &&
    (await hasActiveDirectorProduction(userId, storyId))
  )
    throw new CanvasError(
      'Stop the active production run before generating manually.',
      'conflict'
    );
  return {
    upstream,
    nodeId: receipt.nodeId,
    inputRevision: receipt.inputRevision,
  };
}
