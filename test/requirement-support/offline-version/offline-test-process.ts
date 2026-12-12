import { execFile, execFileSync } from 'node:child_process'
import { promisify } from 'node:util'
import { z } from 'zod'

let 异步执行文件 = promisify(execFile)

type 进程信息 = { pid: number; ppid: number; 内存KB: number; 主进程: boolean }

let Windows进程Schema = z.array(
  z
    .object({
      pid: z.number().int().nonnegative(),
      ppid: z.number().int().nonnegative(),
      memoryKB: z.number().nonnegative().nullable(),
      root: z.boolean(),
    })
    .strict(),
)

let Windows进程脚本 = `
$ErrorActionPreference = 'Stop'
$dir = [regex]::Escape($env:OFFLINE_TEST_BROWSER_DIR)
$pattern = '(?:^|\\s)"?--user-data-dir=(?:"' + $dir + '"|' + $dir + ')(?:"|\\s|$)'
$items = @(Get-CimInstance Win32_Process | ForEach-Object {
  $root = $_.Name -match '^(chrome|chrome-headless-shell)\\.exe$' -and
    $_.CommandLine -match $pattern -and $_.CommandLine -notmatch '(?:^|\\s)"?--type='
  @{ pid = $_.ProcessId; ppid = $_.ParentProcessId;
     memoryKB = if ($null -eq $_.WorkingSetSize) { $null } else { [double]$_.WorkingSetSize / 1024 };
     root = [bool]$root }
})
ConvertTo-Json -InputObject $items -Compress
`

function 解析Windows进程(输出: string): 进程信息[] {
  let 全部 = Windows进程Schema.parse(JSON.parse(输出))
  let 结果 = 全部.filter((进程): boolean => 进程.root)
  let 已收集 = new Set(结果.map((进程): number => 进程.pid))
  for (let 变化 = true; 变化; ) {
    变化 = false
    for (let 进程 of 全部) {
      if (已收集.has(进程.pid) === false && 已收集.has(进程.ppid) === true) {
        已收集.add(进程.pid)
        结果.push(进程)
        变化 = true
      }
    }
  }
  return 结果.map((进程): 进程信息 => {
    if (进程.memoryKB === null) throw new Error(`无法读取浏览器进程 ${String(进程.pid)} 的内存`)
    return { pid: 进程.pid, ppid: 进程.ppid, 内存KB: 进程.memoryKB, 主进程: 进程.root }
  })
}

function 解析Unix进程(输出: string, 用户数据目录: string): 进程信息[] {
  let 标记 = `--user-data-dir=${用户数据目录}`
  let 全部: 进程信息[] = []
  let 根进程ID = new Set<number>()
  for (let 行 of 输出.split('\n')) {
    let 匹配 = /^\s*(\d+)\s+(\d+)\s+(\d+)\s+(.*)$/u.exec(行)
    if (匹配 === null || 匹配[4] === undefined) continue
    let pid = Number(匹配[1])
    let 主进程 = 匹配[4].includes(标记) && 匹配[4].includes(' --type=') === false
    全部.push({ pid, ppid: Number(匹配[2]), 内存KB: Number(匹配[3]), 主进程 })
    if (匹配[4].includes(标记)) 根进程ID.add(pid)
  }
  let 结果 = 全部.filter((进程): boolean => 根进程ID.has(进程.pid))
  let 已收集 = new Set(结果.map((进程): number => 进程.pid))
  for (let 变化 = true; 变化; ) {
    变化 = false
    for (let 进程 of 全部) {
      if (已收集.has(进程.pid) === false && 已收集.has(进程.ppid) === true) {
        已收集.add(进程.pid)
        结果.push(进程)
        变化 = true
      }
    }
  }
  return 结果
}

function 浏览器进程命令(用户数据目录: string): {
  命令: string
  参数: string[]
  选项: { encoding: 'utf8'; maxBuffer: number; windowsHide: boolean; env: NodeJS.ProcessEnv }
} {
  let 选项: { encoding: 'utf8'; maxBuffer: number; windowsHide: boolean; env: NodeJS.ProcessEnv } = {
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
    windowsHide: true,
    env: { ...process.env, OFFLINE_TEST_BROWSER_DIR: 用户数据目录 },
  }
  if (process.platform === 'win32')
    return { 命令: 'powershell.exe', 参数: ['-NoProfile', '-NonInteractive', '-Command', Windows进程脚本], 选项 }
  return { 命令: 'ps', 参数: ['-axo', 'pid=,ppid=,rss=,command='], 选项 }
}

function 解析浏览器进程(输出: string, 用户数据目录: string): 进程信息[] {
  if (process.platform === 'win32') return 解析Windows进程(输出)
  return 解析Unix进程(输出, 用户数据目录)
}

/** 列出浏览器主进程和它的全部子孙进程。 */
export function 列出浏览器进程(用户数据目录: string): 进程信息[] {
  let { 命令, 参数, 选项 } = 浏览器进程命令(用户数据目录)
  return 解析浏览器进程(execFileSync(命令, 参数, 选项), 用户数据目录)
}

export async function 异步列出浏览器进程(用户数据目录: string): Promise<进程信息[]> {
  let { 命令, 参数, 选项 } = 浏览器进程命令(用户数据目录)
  let { stdout } = await 异步执行文件(命令, 参数, 选项)
  return 解析浏览器进程(stdout, 用户数据目录)
}

export function 杀进程们(进程们: 进程信息[]): void {
  if (process.platform === 'win32') {
    for (let 进程 of 进程们.filter((项): boolean => 项.主进程)) {
      try {
        execFileSync('taskkill', ['/pid', String(进程.pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true })
      } catch (错误) {
        // 枚举后浏览器可能已经自行退出; 仍存活时保留强杀失败, 避免掩盖权限或系统错误.
        let 输出 = execFileSync(
          'powershell.exe',
          [
            '-NoProfile',
            '-NonInteractive',
            '-Command',
            `$ErrorActionPreference = 'Stop'; ConvertTo-Json -InputObject ([bool](Get-Process -Id ${String(进程.pid)} -ErrorAction SilentlyContinue))`,
          ],
          { encoding: 'utf8', windowsHide: true },
        )
        if (z.boolean().parse(JSON.parse(输出)) === true) throw 错误
      }
    }
    return
  }
  for (let 进程 of [...进程们].sort((甲, 乙): number => Number(乙.主进程) - Number(甲.主进程))) {
    try {
      process.kill(进程.pid, 'SIGKILL')
    } catch (错误) {
      if (错误 instanceof Error && 'code' in 错误 && 错误.code === 'ESRCH') continue
      throw 错误
    }
  }
}
