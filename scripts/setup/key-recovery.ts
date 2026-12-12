import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { z } from 'zod'
import { 读取环境文件明文 } from './env-crypto-core.mjs'

let 项目根目录 = path.resolve(import.meta.dirname, '../..')
let 临时目录 = path.join(项目根目录, '.key-recovery')
let 私钥路径 = path.join(临时目录, 'private.pem')
let 公钥路径 = path.join(临时目录, 'public-key.txt')
let 密钥路径 = path.join(项目根目录, '.project-config.key')
let 环境目录 = path.join(项目根目录, '.env')
let 密钥文件模式 = z
  .object({
    version: z.literal(1),
    keyId: z.string().regex(/^[a-f0-9]{16}$/u),
    key: z.string().regex(/^[A-Za-z0-9_-]{43}$/u),
  })
  .strict()
  .superRefine((值, 上下文): void => {
    let 密钥 = Buffer.from(值.key, 'base64url')
    if (
      密钥.length !== 32 ||
      密钥.toString('base64url') !== 值.key ||
      crypto.createHash('sha256').update(密钥).digest('hex').slice(0, 16) !== 值.keyId
    ) {
      上下文.addIssue({ code: z.ZodIssueCode.custom, message: '项目密钥校验失败' })
    }
  })
let 密文封装模式 = z
  .object({
    version: z.literal(1),
    algorithm: z.literal('RSA-OAEP-SHA256'),
    ciphertext: z
      .string()
      .min(512)
      .max(4096)
      .regex(/^[A-Za-z0-9+/]+={0,2}$/u),
  })
  .strict()

function 收集已加密环境文件(): string[] {
  if (fs.existsSync(环境目录) === false) return []
  return fs
    .readdirSync(环境目录, { withFileTypes: true })
    .filter(
      (目录项) =>
        目录项.isFile() === true &&
        目录项.name.startsWith('.env.') === true &&
        目录项.name.endsWith('.decode') === false,
    )
    .sort((左, 右) => 左.name.localeCompare(右.name))
    .map((目录项) => path.join(环境目录, 目录项.name))
    .filter((文件路径) =>
      /^[ \t]*CONFIG_ENCRYPTION[ \t]*=[ \t]*true[ \t]*\r?$/mu.test(fs.readFileSync(文件路径, 'utf8')),
    )
}

function 准备恢复(): void {
  if (fs.existsSync(临时目录) === true) {
    let 状态 = fs.lstatSync(临时目录)
    if (状态.isSymbolicLink() === true || 状态.isDirectory() === false) {
      throw new Error('临时恢复目录必须是普通目录')
    }
  }
  if (fs.existsSync(私钥路径) === true || fs.existsSync(公钥路径) === true) {
    throw new Error('临时恢复文件已存在，请保留现有私钥完成恢复，或手动清理后重新准备')
  }
  fs.mkdirSync(临时目录, { recursive: true, mode: 0o700 })
  let { privateKey: 私钥, publicKey: 公钥 } = crypto.generateKeyPairSync('rsa', {
    modulusLength: 3072,
    privateKeyEncoding: { format: 'pem', type: 'pkcs8' },
    publicKeyEncoding: { format: 'der', type: 'spki' },
  })
  fs.writeFileSync(私钥路径, 私钥, { encoding: 'utf8', mode: 0o600, flag: 'wx' })
  fs.writeFileSync(公钥路径, `${公钥.toString('base64')}\n`, { encoding: 'utf8', mode: 0o600, flag: 'wx' })
  console.log('临时私钥已保存至 .key-recovery/private.pem，请保留到恢复完成。')
  console.log('下面是可公开的临时公钥，请复制到 GitHub Actions 的 Recover project config key 手动运行页面：')
  console.log(公钥.toString('base64'))
  console.log('仅选择默认分支。运行成功后下载 project-config-key-recovery 并解压 recovery-payload.json。')
  console.log('恢复命令：npm run task -- key:restore <recovery-payload.json 的绝对路径>')
}

function 恢复密钥(密文路径: string): void {
  if (fs.existsSync(密钥路径) === true) throw new Error('.project-config.key 已存在，拒绝覆盖')
  if (path.isAbsolute(密文路径) === false) throw new Error('请提供 recovery-payload.json 的绝对路径')
  if (fs.statSync(密文路径).size > 8192) throw new Error('恢复文件过大')
  let 封装 = 密文封装模式.parse(JSON.parse(fs.readFileSync(密文路径, 'utf8')))
  let 密文 = Buffer.from(封装.ciphertext, 'base64')
  if (密文.toString('base64') !== 封装.ciphertext) throw new Error('恢复文件编码无效')
  let 私钥 = crypto.createPrivateKey(fs.readFileSync(私钥路径))
  let 位数 = 私钥.asymmetricKeyDetails?.modulusLength
  if (私钥.asymmetricKeyType !== 'rsa' || 位数 === undefined || 位数 < 3072 || 密文.length !== 位数 / 8) {
    throw new Error('临时私钥或恢复密文长度无效')
  }
  let 明文 = crypto.privateDecrypt(
    { key: 私钥, padding: crypto.constants.RSA_PKCS1_OAEP_PADDING, oaepHash: 'sha256' },
    密文,
  )
  let 密钥文件 = 密钥文件模式.parse(JSON.parse(明文.toString('utf8')))
  fs.writeFileSync(密钥路径, `${JSON.stringify(密钥文件, null, 2)}\n`, { encoding: 'utf8', mode: 0o600, flag: 'wx' })
  let 已加密文件组 = 收集已加密环境文件()
  try {
    for (let 文件路径 of 已加密文件组) {
      读取环境文件明文(项目根目录, 文件路径)
    }
  } catch {
    fs.unlinkSync(密钥路径)
    throw new Error('恢复密钥无法解密当前 .env/ 下的已加密环境文件；本次写入的密钥已移除')
  }
  console.log(
    已加密文件组.length === 0
      ? '项目密钥已恢复并完成格式校验（当前 .env/ 下暂无已启用加密的文件）。'
      : `项目密钥已恢复，已解密验证 ${String(已加密文件组.length)} 个环境文件。`,
  )
  console.log('临时私钥仍保留在 .key-recovery/，确认完成后请手动清理该目录。')
}

try {
  let 参数 = z
    .union([z.tuple([z.literal('prepare')]), z.tuple([z.literal('restore'), z.string().min(1)])])
    .parse(process.argv.slice(2))
  switch (参数[0]) {
    case 'prepare':
      准备恢复()
      break
    case 'restore':
      恢复密钥(参数[1])
      break
  }
} catch {
  console.error(
    '密钥恢复失败。命令格式：npm run task -- key:prepare-recovery | npm run task -- key:restore <密文绝对路径>。',
  )
  console.error('检查临时文件是否已存在、当前 key 是否已存在，以及输入文件和 Secret 是否对应当前加密环境。')
  process.exitCode = 1
}
