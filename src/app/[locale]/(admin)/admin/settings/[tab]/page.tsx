import { notFound } from 'next/navigation';
import { getTranslations } from 'next-intl/server';

import { PERMISSIONS } from '@/core/rbac';
import { Header, Main, MainHeader } from '@/shared/blocks/dashboard';
import { FormCard } from '@/shared/blocks/form';
import { assertAdminAction, crumbsOf, openAdminPage } from '@/shared/lib/admin-page';
import { getConfigs, saveConfigs } from '@/shared/models/config';
import { getSettingTabs, isSettingTab, SETTING_GROUPS } from '@/shared/services/settings';
import type { Form } from '@/shared/types/blocks/form';

export default async function AdminSettings({ params }: { params: Promise<{ locale: string; tab: string }> }) {
  await openAdminPage(params, PERMISSIONS.SETTINGS_READ, PERMISSIONS.SETTINGS_WRITE);
  const { tab } = await params;
  if (!isSettingTab(tab)) notFound();

  const t = await getTranslations('admin');
  const [stored, tabs] = await Promise.all([getConfigs(), getSettingTabs(tab)]);
  const saved = t('settings.saved');

  return (
    <>
      <Header crumbs={crumbsOf({ title: t('nav.console'), url: '/admin' }, { title: t('settings.title') })} />
      <Main>
        <MainHeader title={t('settings.title')} description={t('settings.description')} tabs={tabs} />
        {SETTING_GROUPS.filter((group) => group.tab === tab).map((group) => {
          const names = group.fields.map((f) => f.name);
          const form: Form = {
            fields: group.fields.map((f) => ({
              name: f.name,
              type: f.type,
              title: f.label,
              tip: f.hint,
              placeholder: f.placeholder,
              options: f.options,
              value: f.defaultValue,
              attributes: f.type === 'password' ? { autoComplete: 'off' } : undefined,
            })),
            data: stored,
            submit: {
              button: { title: t('settings.save') },
              handler: async (data) => {
                'use server';
                await assertAdminAction(PERMISSIONS.SETTINGS_READ, PERMISSIONS.SETTINGS_WRITE);
                // Only this group's own fields are written.
                const values: Record<string, string> = {};
                for (const name of names) {
                  const value = data.get(name);
                  if (typeof value === 'string') values[name] = value;
                }
                await saveConfigs(values);
                return { status: 'success', message: saved };
              },
            },
          };
          return (
            <FormCard
              key={group.id}
              title={t(`settings.groups.${group.id}`)}
              form={form}
              collapsible
              className="mb-8 md:max-w-xl"
            />
          );
        })}
      </Main>
    </>
  );
}
