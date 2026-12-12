import { z } from 'zod'

// 签名: Ed25519, 签名对象是文件原始字节, .sig 文件内容是 base64. 公钥是 base64 的 32 字节原始公钥

function base64转字节(文本: string): Uint8Array<ArrayBuffer> {
  let 二进制 = atob(文本.trim())
  let 结果 = new Uint8Array(new ArrayBuffer(二进制.length))
  for (let 序号 = 0; 序号 < 二进制.length; 序号++) 结果[序号] = 二进制.charCodeAt(序号)
  return 结果
}

async function 导入公钥(公钥: string): Promise<CryptoKey> {
  try {
    return await crypto.subtle.importKey('raw', base64转字节(公钥), { name: 'Ed25519' }, false, ['verify'])
  } catch (错误) {
    if (错误 instanceof DOMException && 错误.name === 'NotSupportedError')
      throw new Error('当前浏览器不支持 WebCrypto Ed25519, 无法校验版本签名, 请升级浏览器后重试')
    throw new Error(`签名公钥无效: ${错误 instanceof Error ? 错误.message : String(错误)}`)
  }
}

export async function 验证签名(公钥列表: string[], 数据: ArrayBuffer, 签名文本: string): Promise<boolean> {
  let 签名: Uint8Array<ArrayBuffer>
  try {
    签名 = base64转字节(签名文本)
  } catch {
    return false
  }
  for (let 公钥 of 公钥列表) {
    let 密钥 = await 导入公钥(公钥)
    if (await crypto.subtle.verify({ name: 'Ed25519' }, 密钥, 签名, 数据)) return true
  }
  return false
}

export async function 计算sha256(数据: ArrayBuffer): Promise<string> {
  let 摘要 = new Uint8Array(await crypto.subtle.digest('SHA-256', 数据))
  return Array.from(摘要, (字节) => 字节.toString(16).padStart(2, '0')).join('')
}

// 拉取一个已签名的 JSON 文件 (及其 .sig), 验签通过后用模式解析
export async function 拉取已签名JSON<T>(
  文件地址: string,
  签名地址: string,
  公钥列表: string[],
  模式: z.ZodType<T>,
): Promise<T> {
  let [文件响应, 签名响应] = await Promise.all([
    fetch(文件地址, { cache: 'no-store' }),
    fetch(签名地址, { cache: 'no-store' }),
  ])
  if (文件响应.ok === false) throw new Error(`下载失败 (${文件响应.status}): ${文件地址}`)
  if (签名响应.ok === false) throw new Error(`下载失败 (${签名响应.status}): ${签名地址}`)
  let 文件字节 = await 文件响应.arrayBuffer()
  if ((await 验证签名(公钥列表, 文件字节, await 签名响应.text())) === false)
    throw new Error(`签名校验失败: ${文件地址}`)
  return 模式.parse(JSON.parse(new TextDecoder().decode(文件字节)))
}
