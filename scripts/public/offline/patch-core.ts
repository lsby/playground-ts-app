import {
  序列化补丁文件,
  文本转字节,
  补丁载荷模式,
  解析补丁外层,
  解析补丁载荷,
  type 补丁载荷,
} from '../../../src/model/offline-version/offline-maintenance'
import { 网站发布错误 } from '../web-config'
import { 签名, 验签 } from './signing'

// 签名载荷并输出补丁文件文本. 签完立刻用公钥列表验签, 并确认解析结果与载荷一致
export function 签发补丁文本(载荷: 补丁载荷, 私钥: string, 公钥列表: string[]): string {
  let 校验后载荷 = 补丁载荷模式.parse(载荷)
  let 载荷字节 = Buffer.from(文本转字节(JSON.stringify(校验后载荷)))
  let 文本 = 序列化补丁文件(校验后载荷, 载荷字节, 签名(私钥, 载荷字节))
  let 外层 = 解析补丁外层(文本)
  if (验签(公钥列表, Buffer.from(外层.载荷字节), 外层.签名) === false) throw new 网站发布错误('补丁签名后验签失败')
  if (JSON.stringify(解析补丁载荷(外层.载荷字节)) !== JSON.stringify(校验后载荷))
    throw new 网站发布错误('补丁载荷往返校验失败')
  return 文本
}
