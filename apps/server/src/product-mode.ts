/**
 * 产品运行形态（面向发行与数据边界，不等同于旧的 YZ_AUTH_MODE）。
 *
 * - enterprise（默认）：本地企业版 / 网络版，登录、多用户、企业空间与租户体系。
 * - personal：本地个人版，无登录，独立 personal.db，接口不做账号鉴权。
 *
 * 说明：个人版仍复用现有服务端实现，因此内部用内置 guest 作为数据归属兜底；
 * 该身份不对用户展示，也不构成登录账号。EXE/Android 个人发行包必须显式注入
 * YZ_PRODUCT_MODE=personal，普通服务启动保持 enterprise。
 */
export type ProductMode = 'enterprise' | 'personal';

export function getProductMode(): ProductMode {
  const raw = String(process.env.YZ_PRODUCT_MODE || '').trim().toLowerCase();
  return raw === 'personal' ? 'personal' : 'enterprise';
}

export function isPersonalProduct(): boolean {
  return getProductMode() === 'personal';
}

export function productDatabaseFileName(): string {
  return isPersonalProduct() ? 'personal.db' : 'data.db';
}

export function productDataDirectoryName(): string {
  return isPersonalProduct() ? 'yan-zhi-personal' : 'yan-zhi';
}
