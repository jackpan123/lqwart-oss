import { Empty } from '@/shared/blocks/common';
import { WorkspacePanel } from '@/shared/blocks/settings/workspace-panel';
import { getUserInfo } from '@/shared/models/user';

export default async function WorkspacePage() {
  const user = await getUserInfo();
  if (!user) {
    return <Empty message="no auth" />;
  }

  return <WorkspacePanel />;
}
