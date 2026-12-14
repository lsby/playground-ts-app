import { execFileSync } from 'child_process'
import path from 'path'
import { z } from 'zod'

let 进程信息模式 = z.object({
  ProcessId: z.number().int().positive(),
  ParentProcessId: z.number().int().nonnegative(),
  CommandLine: z.string().nullable(),
})

type 进程信息 = { pid: number; ppid: number; cmd: string }

let 开发命令特征列表 = [
  'dev:web',
  'dev:pure-frontend',
  'dev:electron',
  'dev:test',
  'run:web:dev',
  'run:pure-frontend:dev',
  'run:service:dev',
  'run:electron:dev',
  'watch:type',
  '--watch',
  'scripts/watch/watch.ts',
  'scripts\\watch\\watch.ts',
  'parcel',
  'src/app/app.ts',
  'src\\app\\app.ts',
  'src/electron.ts',
  'src\\electron.ts',
]

function 获取项目根目录(): string {
  return path.resolve(import.meta.dirname, '../..')
}

function 列出系统进程(): 进程信息[] {
  if (process.platform === 'win32') {
    let 脚本 =
      'Get-CimInstance Win32_Process | Where-Object { $_.CommandLine } | Select-Object ProcessId,ParentProcessId,CommandLine | ConvertTo-Json -Compress'
    let 输出 = execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', 脚本], {
      encoding: 'utf8',
      windowsHide: true,
      maxBuffer: 10 * 1024 * 1024,
    }).trim()
    if (输出 === '') return []
    let 原始: unknown = JSON.parse(输出)
    let 列表 = Array.isArray(原始) ? z.array(进程信息模式).parse(原始) : [进程信息模式.parse(原始)]
    return 列表.map((项) => ({ pid: 项.ProcessId, ppid: 项.ParentProcessId, cmd: 项.CommandLine ?? '' }))
  }

  let 输出 = execFileSync('ps', ['-eo', 'pid=,ppid=,args='], { encoding: 'utf8', maxBuffer: 10 * 1024 * 1024 })
  let 结果: 进程信息[] = []
  for (let 行 of 输出.split(/\r?\n/u)) {
    let 匹配 = /^\s*(\d+)\s+(\d+)\s+(.+)$/u.exec(行)
    if (匹配 === null) continue
    let pid = Number(匹配[1])
    let ppid = Number(匹配[2])
    let cmd = 匹配[3] ?? ''
    if (Number.isInteger(pid) === true && Number.isInteger(ppid) === true) {
      结果.push({ pid, ppid, cmd })
    }
  }
  return 结果
}

function 收集自身及祖先Pid(进程表: 进程信息[]): Set<number> {
  let 父进程映射 = new Map<number, number>()
  for (let 进程 of 进程表) 父进程映射.set(进程.pid, 进程.ppid)
  let 排除 = new Set<number>()
  let 当前: number | undefined = process.pid
  while (当前 !== undefined && 排除.has(当前) === false && 当前 > 0) {
    排除.add(当前)
    当前 = 父进程映射.get(当前)
  }
  return 排除
}

function 属于当前项目开发进程(cmd: string, 项目根目录: string): boolean {
  let 规范命令 = cmd.toLowerCase().replace(/\//gu, '\\')
  let 规范根 = 项目根目录.toLowerCase().replace(/\//gu, '\\')
  if (规范命令.includes(规范根) === false) return false
  return 开发命令特征列表.some((特征) => 规范命令.includes(特征.toLowerCase().replace(/\//gu, '\\')))
}

function 结束进程树(pid: number): boolean {
  try {
    if (process.platform === 'win32') {
      execFileSync('taskkill', ['/F', '/T', '/PID', String(pid)], { stdio: 'ignore', windowsHide: true })
    } else {
      process.kill(pid, 'SIGKILL')
    }
    return true
  } catch {
    return false
  }
}

function 休眠(毫秒: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, 毫秒)
  })
}

export async function 停止当前项目开发进程(): Promise<void> {
  let 项目根目录 = 获取项目根目录()
  let 进程表: 进程信息[]
  try {
    进程表 = 列出系统进程()
  } catch (错误: unknown) {
    console.warn('扫描开发进程失败，跳过自动清理:', 错误 instanceof Error ? 错误.message : String(错误))
    return
  }

  let 排除集合 = 收集自身及祖先Pid(进程表)
  let 目标列表 = 进程表.filter(
    (进程) => 排除集合.has(进程.pid) === false && 属于当前项目开发进程(进程.cmd, 项目根目录) === true,
  )
  if (目标列表.length === 0) return

  let 已结束数量 = 0
  for (let 目标 of 目标列表) {
    if (结束进程树(目标.pid) === true) 已结束数量 += 1
  }
  if (已结束数量 > 0) {
    console.log(`已自动结束 ${String(已结束数量)} 个当前项目的开发进程`)
    await 休眠(500)
  }
}
