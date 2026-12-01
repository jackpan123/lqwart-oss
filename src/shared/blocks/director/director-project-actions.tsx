'use client';

/**
 * 项目列表的取数 + 改名/删除动作 —— 入口轨与全量页**共用同一只 hook**。
 *
 * 那只 hook 一次维护两套缓存(首页轨的 `storiesKeys` 与全量页的
 * `infiniteStoriesKeys`),改名/删除都对两套各打一遍补丁。我们这边两面都
 * 从本 hook 取数,所以只需要一份状态。
 *
 * 这一版补齐的三件事(此前 `director-projects-page.tsx` 全缺):
 * 1. **看 `res.ok` / 信封的 `success`**。旧代码是裸 `await fetch(...)` 之后
 *    直接 `onChanged()` —— 接口回 401/500 时 UI 照样刷新,名字没改也没有任何
 *    提示,用户以为改成功了。
 * 2. **乐观更新 + 失败回滚**。先本地改名/摘掉卡,请求失败再放回去。
 * 3. **toast**。成功 `Story renamed` / `Story deleted`,失败
 *
 * 分页:`GET /api/director/projects?limit=&cursor=` 是本批新加的(见该路由
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';

import { useAppContext } from '@/shared/contexts/app';
import type { DirectorProject } from '@/shared/contracts/director';

import { UNTITLED_PROJECT } from './director-project-meta';

interface Envelope<T> {
  success: boolean;
  data?: T;
  error?: { code?: string; message?: string };
}

interface ProjectPage {
  projects: DirectorProject[];
  nextCursor: string | null;
  hasMore: boolean;
}

async function readEnvelope<T>(res: Response): Promise<T | null> {
  if (!res.ok) return null;
  const payload = (await res.json()) as Envelope<T>;
  return payload.success && payload.data ? payload.data : null;
}

export interface DirectorProjectListState {
  projects: DirectorProject[];
  loaded: boolean;
  loadingMore: boolean;
  hasMore: boolean;
  loadMore: () => void;
  reload: () => void;
  /** 正在就地改名的那张卡;null = 无。 */
  renamingId: string | null;
  renameSubmittingId: string | null;
  /** 是否已解析出「可管理」(登录用户才有 ⋮ 菜单)。 */
  canManage: boolean;
  onMenuAction: (project: DirectorProject, action: 'rename' | 'delete') => void;
  cancelRename: () => void;
  submitRename: (project: DirectorProject, next: string) => void;
  /** 待确认删除的项目;调用方据此渲染确认弹框。 */
  deleteTarget: DirectorProject | null;
  deleting: boolean;
  cancelDelete: () => void;
  confirmDelete: () => void;
}

export function useDirectorProjects(options?: {
  /** 每页条数;不给就一次取回(旧行为,首页轨与切换器用)。 */
  pageSize?: number;
  /**
   * 置 false 时整只 hook 不发请求。给「宿主已经持有一份列表、组件只是
   * 拿来用」的场合(见 `DirectorProjectsRow` 的 `list` prop)—— hook 不能
   * 条件调用,不给这道闸就会同一个端点拉两遍。
   */
  enabled?: boolean;
}): DirectorProjectListState {
  const pageSize = options?.pageSize;
  const enabled = options?.enabled ?? true;
  const { user } = useAppContext();
  const [projects, setProjects] = useState<DirectorProject[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [cursor, setCursor] = useState<string | null>(null);
  const [hasMore, setHasMore] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);

  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameSubmittingId, setRenameSubmittingId] = useState<string | null>(
    null
  );
  const [deleteTarget, setDeleteTarget] = useState<DirectorProject | null>(null);
  const [deleting, setDeleting] = useState(false);

  /** 同一页在飞时再触底不重发(IntersectionObserver 会连发好几下)。 */
  const loadingRef = useRef(false);

  useEffect(() => {
    if (!enabled) return;
    if (!user) {
      setProjects([]);
      setCursor(null);
      setHasMore(false);
      setLoaded(true);
      return;
    }
    let cancelled = false;
    setLoaded(false);
    (async () => {
      try {
        const query = pageSize ? `?limit=${pageSize}` : '';
        const page = await readEnvelope<ProjectPage>(
          await fetch(`/api/director/projects${query}`)
        );
        if (cancelled || !page) return;
        setProjects(page.projects);
        setCursor(page.nextCursor);
        setHasMore(page.hasMore);
      } catch (err) {
        console.error('[director] projects load failed', err);
      } finally {
        if (!cancelled) setLoaded(true);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [user, reloadKey, pageSize, enabled]);

  const loadMore = useCallback(() => {
    const next = cursor;
    if (!next || loadingRef.current) return;
    loadingRef.current = true;
    setLoadingMore(true);
    (async () => {
      try {
        const page = await readEnvelope<ProjectPage>(
          await fetch(
            `/api/director/projects?limit=${pageSize ?? 24}&cursor=${encodeURIComponent(next)}`
          )
        );
        if (!page) return;
        /*
         * 按 id 去重再拼:翻页期间上一页里的某条被改名/删除会让服务端的
         * 窗口整体左移,不去重就会出现同一张卡两次。
         */
        setProjects((prev) => {
          const seen = new Set(prev.map((item) => item.id));
          return [...prev, ...page.projects.filter((p) => !seen.has(p.id))];
        });
        setCursor(page.nextCursor);
        setHasMore(page.hasMore);
      } catch (err) {
        console.error('[director] projects page load failed', err);
      } finally {
        loadingRef.current = false;
        setLoadingMore(false);
      }
    })();
  }, [cursor, pageSize]);

  const submitRename = useCallback(
    (project: DirectorProject, raw: string) => {
      const next = raw.trim();
      setRenamingId(null);
      if (!next || next === project.name) return;
      const previous = project.name;
      setRenameSubmittingId(project.id);
      // 乐观:先把新名字画上去,失败再放回旧的。
      setProjects((prev) =>
        prev.map((item) =>
          item.id === project.id ? { ...item, name: next } : item
        )
      );
      (async () => {
        try {
          const res = await fetch(`/api/director/projects/${project.id}`, {
            method: 'PATCH',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ name: next }),
          });
          const ok = await readEnvelope<unknown>(res);
          if (!ok) throw new Error(`rename failed: ${res.status}`);
          toast.success('Story renamed');
        } catch (err) {
          console.error('[director] rename failed', err);
          setProjects((prev) =>
            prev.map((item) =>
              item.id === project.id ? { ...item, name: previous } : item
            )
          );
          toast.error("Couldn't rename the story.");
        } finally {
          setRenameSubmittingId(null);
        }
      })();
    },
    []
  );

  const confirmDelete = useCallback(() => {
    const target = deleteTarget;
    if (!target || deleting) return;
    setDeleting(true);
    (async () => {
      try {
        const res = await fetch(`/api/director/projects/${target.id}`, {
          method: 'DELETE',
        });
        const ok = await readEnvelope<unknown>(res);
        if (!ok) throw new Error(`delete failed: ${res.status}`);
        setProjects((prev) => prev.filter((item) => item.id !== target.id));
        toast.success('Story deleted');
      } catch (err) {
        console.error('[director] delete failed', err);
        toast.error("Couldn't delete the story.");
      } finally {
        /*
         * 成败都关窗。`AssetConfirmDialog` 里有一道 `fired` 闸(防退场动画
         * 那 200ms 内被双击提交第二遍),失败后把窗留着,那颗 Confirm 就是
         * 死的 —— 用户看着一个点不动的按钮。失败的说明交给 toast。
         */
        setDeleteTarget(null);
        setDeleting(false);
      }
    })();
  }, [deleteTarget, deleting]);

  const onMenuAction = useCallback(
    (project: DirectorProject, action: 'rename' | 'delete') => {
      if (action === 'rename') setRenamingId(project.id);
      else setDeleteTarget(project);
    },
    []
  );

  return {
    projects,
    loaded,
    loadingMore,
    hasMore,
    loadMore,
    reload: () => setReloadKey((k) => k + 1),
    renamingId,
    renameSubmittingId,
    canManage: Boolean(user),
    onMenuAction,
    cancelRename: () => setRenamingId(null),
    submitRename,
    deleteTarget,
    deleting,
    cancelDelete: () => setDeleteTarget(null),
    confirmDelete,
  };
}

export function directorDeleteDialogCopy(project: DirectorProject | null) {
  return {
    title: project
      ? `Delete "${project.name || UNTITLED_PROJECT}"?`
      : 'Delete story',
    description:
      "This project will be permanently deleted and can't be recovered",
  };
}
