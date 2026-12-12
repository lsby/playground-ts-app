import crypto from 'crypto'

// Ed25519 的原始公钥是 32 字节, 浏览器 WebCrypto importKey('raw') 可直接使用
let 原始公钥长度 = 32
let 公钥SPKI前缀 = Buffer.from('302a300506032b6570032100', 'hex')

export type 签名密钥对 = { 私钥: string; 公钥: string }

// 私钥: base64 的 PKCS8 DER; 公钥: base64 的 32 字节原始公钥
export function 生成签名密钥对(): 签名密钥对 {
  let { privateKey, publicKey } = crypto.generateKeyPairSync('ed25519')
  let 私钥 = privateKey.export({ type: 'pkcs8', format: 'der' }).toString('base64')
  let 公钥 = 由公钥对象导出原始公钥(publicKey)
  return { 私钥, 公钥 }
}

function 由公钥对象导出原始公钥(公钥对象: crypto.KeyObject): string {
  let spki = 公钥对象.export({ type: 'spki', format: 'der' })
  if (
    spki.length !== 公钥SPKI前缀.length + 原始公钥长度 ||
    spki.subarray(0, 公钥SPKI前缀.length).equals(公钥SPKI前缀) === false
  )
    throw new Error('Ed25519 公钥格式异常')
  return spki.subarray(公钥SPKI前缀.length).toString('base64')
}

function 读取私钥对象(私钥: string): crypto.KeyObject {
  let 密钥 = crypto.createPrivateKey({ key: Buffer.from(私钥, 'base64'), format: 'der', type: 'pkcs8' })
  if (密钥.asymmetricKeyType !== 'ed25519') throw new Error('签名私钥不是 Ed25519 密钥')
  return 密钥
}

export function 由私钥推导公钥(私钥: string): string {
  return 由公钥对象导出原始公钥(crypto.createPublicKey(读取私钥对象(私钥)))
}

function 读取公钥对象(公钥: string): crypto.KeyObject {
  let 原始 = Buffer.from(公钥, 'base64')
  if (原始.length !== 原始公钥长度) throw new Error('签名公钥必须是 32 字节原始 Ed25519 公钥的 base64')
  return crypto.createPublicKey({ key: Buffer.concat([公钥SPKI前缀, 原始]), format: 'der', type: 'spki' })
}

export function 解析公钥列表(文本: string): string[] {
  let 列表 = 文本
    .split(',')
    .map((项): string => 项.trim())
    .filter((项): boolean => 项 !== '')
  if (列表.length === 0) throw new Error('签名公钥列表不能为空')
  for (let 公钥 of 列表) 读取公钥对象(公钥)
  if (new Set(列表).size !== 列表.length) throw new Error('签名公钥列表存在重复项')
  return 列表
}

// 签名对象是文件原始字节, 返回 base64
export function 签名(私钥: string, 内容: Buffer): string {
  return crypto.sign(null, 内容, 读取私钥对象(私钥)).toString('base64')
}

export function 验签(公钥列表: string[], 内容: Buffer, 签名文本: string): boolean {
  let 签名字节 = Buffer.from(签名文本.trim(), 'base64')
  return 公钥列表.some((公钥): boolean => crypto.verify(null, 内容, 读取公钥对象(公钥), 签名字节))
}
