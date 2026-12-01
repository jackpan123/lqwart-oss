'use client';

import { useTranslations } from 'next-intl';

import {
  Dialog,
  DialogContent,
  DialogTitle,
} from '@/shared/components/ui/dialog';
import { Drawer, DrawerContent, DrawerTitle } from '@/shared/components/ui/drawer';
import { useAppContext } from '@/shared/contexts/app';
import { useMediaQuery } from '@/shared/hooks/use-media-query';

import { AuthForm } from './auth-form';

/**
 * 登录/注册弹窗壳。
 * 桌面 Dialog / 移动 Drawer;三视图(登录两步/注册/重置)由 AuthForm 内部
 * 切换,视觉标题也由 AuthForm 渲染——这里只留 sr-only 标题满足 a11y。
 * 关闭即卸载 AuthForm,每次打开回到初始视图。
 */
export function SignModal({ callbackUrl = '/' }: { callbackUrl?: string }) {
  const t = useTranslations('common.sign');
  const { isShowSignModal, setIsShowSignModal, signModalMode } =
    useAppContext();

  const isDesktop = useMediaQuery('(min-width: 768px)');

  const handleOpenChange = (open: boolean) => {
    setIsShowSignModal(open);
  };

  const formContent = isShowSignModal ? (
    <AuthForm
      variant="modal"
      initialMode={signModalMode}
      callbackUrl={callbackUrl}
    />
  ) : null;

  if (isDesktop) {
    return (
      <Dialog open={isShowSignModal} onOpenChange={handleOpenChange}>
        <DialogContent className="rounded-[20px] border-white/[0.06] bg-[#1c1d21] p-6 text-[#edeef0] sm:max-w-[425px]">
          <DialogTitle className="sr-only">{t('sign_in_title')}</DialogTitle>
          {formContent}
        </DialogContent>
      </Dialog>
    );
  }

  return (
    <Drawer open={isShowSignModal} onOpenChange={handleOpenChange}>
      <DrawerContent className="border-white/[0.06] bg-[#1c1d21] text-[#edeef0]">
        <DrawerTitle className="sr-only">{t('sign_in_title')}</DrawerTitle>
        <div className="px-4 pt-2 pb-8">{formContent}</div>
      </DrawerContent>
    </Drawer>
  );
}
