import { 项目标识 } from '../../../app/meta-info'

// 登录令牌在 localStorage 中的键. 单独成文件, 让离线外壳页面不必引入整个 API 管理器
export let 登录令牌存储键 = `${项目标识}-api-token`
