import { z } from 'zod'

export let 独立归档魔数 = 'LSBYSA01'
export let 独立数据库路径 = '/__standalone_db__.bin'
export let 独立元数据路径 = '/__standalone_meta__.json'

export type 独立程序平台 = 'win-x64' | 'linux-x64' | 'macos-arm64'

export type 独立平台选项 = { 平台: 独立程序平台; 名称: string; 壳文件名: string; 输出扩展名: string }

export let 独立平台列表: 独立平台选项[] = [
  { 平台: 'win-x64', 名称: 'Windows (x64)', 壳文件名: 'standalone-server-win-x64.exe', 输出扩展名: '.exe' },
  { 平台: 'linux-x64', 名称: 'Linux (x64)', 壳文件名: 'standalone-server-linux-x64', 输出扩展名: '' },
  { 平台: 'macos-arm64', 名称: 'macOS (Apple Silicon)', 壳文件名: 'standalone-server-macos-arm64', 输出扩展名: '' },
]

export let 独立元数据模式 = z
  .object({ schemaVersion: z.literal(1), instanceId: z.string().min(1), hasDatabase: z.boolean() })
  .strict()
export type 独立元数据 = z.infer<typeof 独立元数据模式>

export type 独立归档条目 = { path: string; contentType: string; isGzip: boolean; bytes: Uint8Array }

function 写入小端32位(目标: Uint8Array, 偏移: number, 值: number): void {
  let 视图 = new DataView(目标.buffer, 目标.byteOffset, 目标.byteLength)
  视图.setUint32(偏移, 值, true)
}

function 写入小端64位(目标: Uint8Array, 偏移: number, 值: number): void {
  let 视图 = new DataView(目标.buffer, 目标.byteOffset, 目标.byteLength)
  视图.setBigUint64(偏移, BigInt(值), true)
}

export function 构造跳转首页HTML(目标路径: string): string {
  let 安全路径 = 目标路径.replace(/"/gu, '&quot;')
  return [
    '<!DOCTYPE html>',
    '<html lang="zh-CN">',
    '<head>',
    '<meta charset="utf-8">',
    `<meta http-equiv="refresh" content="0;url=${安全路径}">`,
    '<title>正在启动...</title>',
    '</head>',
    '<body>',
    `<script>location.replace(${JSON.stringify(目标路径)});</script>`,
    `<p>正在启动应用，若未自动跳转请点击 <a href="${安全路径}">这里</a>。</p>`,
    '</body>',
    '</html>',
    '',
  ].join('\n')
}

/**
 * 构造 LSBYSA01 自包含独立运行归档:
 * [空壳二进制] + [4B索引长度] + [索引文本] + [各条目字节] + [8B归档起始偏移] + [8B魔数]
 */
export function 构造独立归档字节(空壳二进制: Uint8Array, 条目列表: 独立归档条目[]): Uint8Array<ArrayBuffer> {
  let 编码器 = new TextEncoder()
  let 魔数字节 = 编码器.encode(独立归档魔数)

  let 索引文本字节 = new Uint8Array(0)
  let 数据区起点 = 4
  let 已收敛 = false
  // 偏移量字符串位数变化最多引起 1~2 轮长度微调, 最多迭代 5 次收敛
  for (let 轮次 = 0; 轮次 < 5; 轮次++) {
    let 行列表: string[] = []
    let 当前偏移 = 数据区起点
    for (let 条目 of 条目列表) {
      let 干净路径 = 条目.path.replace(/[\t\r\n]/gu, '')
      let 干净类型 = 条目.contentType.replace(/[\t\r\n]/gu, '')
      行列表.push(`${干净路径}\t${干净类型}\t${条目.isGzip ? '1' : '0'}\t${当前偏移}\t${条目.bytes.byteLength}`)
      当前偏移 += 条目.bytes.byteLength
    }
    let 新索引字节 = 编码器.encode(`${行列表.join('\n')}\n`)
    let 新起点 = 4 + 新索引字节.byteLength
    索引文本字节 = 新索引字节
    if (新起点 === 数据区起点) {
      已收敛 = true
      break
    }
    数据区起点 = 新起点
  }
  if (已收敛 === false) {
    throw new Error('构造独立归档索引偏移未能收敛')
  }

  let 数据总长 = 0
  for (let 条目 of 条目列表) 数据总长 += 条目.bytes.byteLength

  let 归档起点 = 空壳二进制.byteLength
  let 总长度 = 归档起点 + 4 + 索引文本字节.byteLength + 数据总长 + 16
  let 结果 = new Uint8Array(总长度)

  结果.set(空壳二进制, 0)
  写入小端32位(结果, 归档起点, 索引文本字节.byteLength)
  结果.set(索引文本字节, 归档起点 + 4)

  let 写指针 = 归档起点 + 4 + 索引文本字节.byteLength
  for (let 条目 of 条目列表) {
    结果.set(条目.bytes, 写指针)
    写指针 += 条目.bytes.byteLength
  }

  写入小端64位(结果, 写指针, 归档起点)
  结果.set(魔数字节, 写指针 + 8)
  return 结果
}
