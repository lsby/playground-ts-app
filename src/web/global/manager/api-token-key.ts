import { 项目标识 } from '../../../app/meta-info'

// 登录令牌在 localStorage 中的键. 单独成文件, 让离线外壳页面不必引入整个 API 管理器
export let 登录令牌存储键 = `${项目标识}-api-token`
// 令牌代数: 离线版本框架下, 登录写入令牌时同时记下当时当前指针的 switchedAt. 页面启动和每次取得运行锁时比较它与当前指针,
// 不同说明令牌是切换数据库之前登录的, 必须清除 (设计稿 "本机登录状态")
export let 登录令牌代数存储键 = `${项目标识}-api-token-generation`

/** 同时清除本机保存的令牌与它的代数 (切换当前指针的页面立即清除用, 其他页面靠代数判断补上) */
export function 清除本机登录令牌存储(): void {
  localStorage.removeItem(登录令牌存储键)
  localStorage.removeItem(登录令牌代数存储键)
}
