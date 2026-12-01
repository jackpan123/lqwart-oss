import type { Metadata } from 'next';

import { InviteAccept } from '@/shared/blocks/settings/invite-accept';

export const metadata: Metadata = {
  title: 'Workspace invitation | lqwart',
  robots: { index: false, follow: false },
};

export default async function InvitePage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  return (
    <div className="min-h-[70vh] px-4 pb-24">
      <InviteAccept invitationId={id} />
    </div>
  );
}
