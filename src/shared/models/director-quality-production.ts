import 'server-only';

import type { db } from '@/core/db';
import { DirectorExportInput } from '@/shared/contracts/director';
import { dispatchDirectorExport } from '@/shared/lib/platform-client';

import { createDirectorExport, getDirectorExport } from './director-export';
import {
  getDirectorQualityState,
  ownedDirectorQualityExport,
} from './director-quality';
import {
  directorQualityFingerprint,
  readDirectorQualitySnapshot,
} from './director-quality-snapshot';

export async function executeProductionExport(input: {
  userId: string;
  storyId: string;
  requestKey: string;
  purpose: 'preview' | 'final';
  /** Internal runtime fencing, never accepted from the public export payload. */
  admission?: {
    beforeInsert(tx: ReturnType<typeof db>): Promise<void>;
    dispatch(exportId: string): Promise<boolean>;
  };
}): Promise<{
  status: 'pending' | 'done';
  exportId: string;
  fingerprint: string;
}> {
  const created = await createDirectorExport(
    input.userId,
    input.storyId,
    DirectorExportInput.parse({
      purpose: input.purpose,
      requestKey: input.requestKey,
      endCard: false,
      nextEpisodeTeaser: false,
    }),
    input.admission
  );
  if (!created || created === 'busy')
    throw new Error(
      created === 'busy'
        ? 'Another export is already running. Resume when it finishes.'
        : 'The cut is not ready to render.'
    );
  const [record, frozen] = await Promise.all([
    getDirectorExport(input.userId, created.exportId),
    ownedDirectorQualityExport(input.userId, input.storyId, created.exportId),
  ]);
  const snapshot = readDirectorQualitySnapshot(frozen?.snapshot);
  if (!record || !snapshot) throw new Error('Export receipt is unavailable.');
  if (record.status === 'failed')
    throw new Error(
      record.error ?? 'Rendering failed. Request an explicit export retry.'
    );
  if (record.status === 'queued') {
    // A lost dispatch response keeps this same receipt. Re-delivery is safe:
    // the renderer claims the existing export rather than creating a new one.
    const dispatched = await (
      input.admission?.dispatch ?? dispatchDirectorExport
    )(created.exportId);
    if (!dispatched)
      throw new Error(
        'Export dispatch is temporarily unavailable; resume the same request.'
      );
  }
  return {
    status: record.status === 'done' ? 'done' : 'pending',
    exportId: record.id,
    fingerprint: await directorQualityFingerprint(snapshot),
  };
}

export async function checkProductionQuality(input: {
  userId: string;
  storyId: string;
  previewExportId: string;
}): Promise<{ passed: boolean; fingerprint: string; reviewIds: string[] }> {
  const state = await getDirectorQualityState(
    input.userId,
    input.storyId,
    input.previewExportId
  );
  if (!state?.fingerprint)
    throw new Error('The preview must finish before quality review.');
  return {
    passed: state.finalGate.allowed,
    fingerprint: state.fingerprint,
    reviewIds: state.review ? [state.review.id] : [],
  };
}
