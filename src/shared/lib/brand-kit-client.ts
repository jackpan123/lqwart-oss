import { toast } from 'sonner';

/**
 * 🖼 Save to Brand Kit(卡片 ⋮ 菜单与详情弹框共用)。只送 assetId —— 服务端自己
 * 解析 URL,不收客户端 URL(models/brand-kit.ts 头注)。幂等:重复点不会堆重复
 * 格子,所以成功文案说的是「在库里了」而不是「新增了一条」。
 * 成功与失败的 toast 都在这里出,调用方不必再管。返回是否成功。
 */
export async function saveAssetToBrandKit(assetId: string): Promise<boolean> {
  try {
    const res = await fetch('/api/brand-kit', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ assetId }),
    });
    if (!res.ok) {
      toast.error("Couldn't save to Brand Kit");
      return false;
    }
    toast.success('Saved to Brand Kit');
    return true;
  } catch {
    toast.error("Couldn't save to Brand Kit");
    return false;
  }
}
