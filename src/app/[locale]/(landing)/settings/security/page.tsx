import { Empty } from '@/shared/blocks/common';
import { SecurityPanel } from '@/shared/blocks/settings/security-panel';
import { hasCredentialAccount } from '@/shared/models/account';
import { getUserInfo } from '@/shared/models/user';

export default async function SecurityPage() {
  const user = await getUserInfo();
  if (!user) {
    return <Empty message="no auth" />;
  }

  const hasPassword = await hasCredentialAccount(user.id);

  return <SecurityPanel email={user.email} hasPassword={hasPassword} />;
}
