import crypto from 'node:crypto'
import fs from 'node:fs'
import { pathToFileURL } from 'node:url'

export function 封装恢复密钥(公钥文本, 密钥文件文本) {
  if (typeof 公钥文本 !== 'string' || 公钥文本.length > 4096 || /^[A-Za-z0-9+/]+={0,2}$/u.test(公钥文本) === false) {
    throw new Error('恢复公钥必须是 base64 DER/SPKI')
  }
  let 公钥字节 = Buffer.from(公钥文本, 'base64')
  if (公钥字节.toString('base64') !== 公钥文本) throw new Error('恢复公钥编码无效')
  let 公钥 = crypto.createPublicKey({ key: 公钥字节, format: 'der', type: 'spki' })
  let 位数 = 公钥.asymmetricKeyDetails?.modulusLength
  if (公钥.asymmetricKeyType !== 'rsa' || 位数 === undefined || 位数 < 3072) {
    throw new Error('恢复公钥必须使用至少 3072 位 RSA')
  }
  if (公钥.export({ format: 'der', type: 'spki' }).equals(公钥字节) === false) {
    throw new Error('恢复公钥 DER/SPKI 格式无效')
  }
  if (typeof 密钥文件文本 !== 'string' || 密钥文件文本.length > 2048) {
    throw new Error('项目密钥 Secret 缺失或过长')
  }
  let 密钥文件 = JSON.parse(密钥文件文本)
  if (
    typeof 密钥文件 !== 'object' ||
    密钥文件 === null ||
    Array.isArray(密钥文件) === true ||
    Object.keys(密钥文件).sort().join(',') !== 'key,keyId,version' ||
    密钥文件.version !== 1 ||
    typeof 密钥文件.keyId !== 'string' ||
    /^[a-f0-9]{16}$/u.test(密钥文件.keyId) === false ||
    typeof 密钥文件.key !== 'string' ||
    /^[A-Za-z0-9_-]{43}$/u.test(密钥文件.key) === false
  ) {
    throw new Error('项目密钥 Secret 不符合契约')
  }
  let 密钥 = Buffer.from(密钥文件.key, 'base64url')
  if (
    密钥.length !== 32 ||
    密钥.toString('base64url') !== 密钥文件.key ||
    crypto.createHash('sha256').update(密钥).digest('hex').slice(0, 16) !== 密钥文件.keyId
  ) {
    throw new Error('项目密钥 Secret 校验失败')
  }
  let 密文 = crypto.publicEncrypt(
    { key: 公钥, padding: crypto.constants.RSA_PKCS1_OAEP_PADDING, oaepHash: 'sha256' },
    Buffer.from(JSON.stringify(密钥文件), 'utf8'),
  )
  return { version: 1, algorithm: 'RSA-OAEP-SHA256', ciphertext: 密文.toString('base64') }
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    let 密文封装 = 封装恢复密钥(process.env['RECOVERY_PUBLIC_KEY'], process.env['PROJECT_CONFIG_KEY_FILE'])
    delete process.env['PROJECT_CONFIG_KEY_FILE']
    fs.writeFileSync('recovery-payload.json', `${JSON.stringify(密文封装, null, 2)}\n`, {
      encoding: 'utf8',
      mode: 0o600,
      flag: 'wx',
    })
    console.log('已生成仅能用本次临时私钥解密的恢复文件。')
  } catch {
    console.error('密钥恢复封装失败；请检查 Secret 契约和 RSA 公钥。')
    process.exitCode = 1
  }
}
