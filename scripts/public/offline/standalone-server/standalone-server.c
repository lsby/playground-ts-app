/*
 * 极简独立离线静态服务器壳 (跨平台: Windows / macOS / Linux)
 *
 * 支持两种运行模式:
 * 1. 自包含单文件模式: 读取拼接在自身可执行文件末尾的 LSBYSA01 归档
 *    末尾结构 (最后 16 字节):
 *      [uint64_t 归档起始偏移 (小端)] [8字节魔数 "LSBYSA01"]
 *    归档起始处:
 *      [uint32_t 索引文本长度 (小端)] [索引文本] [文件数据块...]
 *    索引文本每行格式 (LF 分隔):
 *      <URL路径>\t<Content-Type>\t<是否gzip(0或1)>\t<相对归档起始的偏移>\t<字节长度>\n
 *
 * 2. 目录模式 (调试/外置资源): 若末尾无 LSBYSA01 魔数, 则托管同目录下 www/ 或命令行指定目录
 *
 * 编译示例 (Zig):
 *   Windows: zig cc standalone-server.c -o standalone-server.exe -lws2_32 -lshell32 -Os -s
 *   Linux:   zig cc standalone-server.c -target x86_64-linux-musl -o standalone-server-linux -lpthread -Os -s
 *   macOS:   zig cc standalone-server.c -target aarch64-macos -o standalone-server-macos -Os -s
 */

#ifdef _WIN32
#define _CRT_SECURE_NO_WARNINGS
#define WIN32_LEAN_AND_MEAN
#include <winsock2.h>
#include <ws2tcpip.h>
#include <windows.h>
#include <shellapi.h>
typedef SOCKET sock_t;
#define INVALID_SOCK INVALID_SOCKET
#define close_sock closesocket
#else
#include <arpa/inet.h>
#include <netinet/in.h>
#include <pthread.h>
#include <sys/socket.h>
#include <sys/stat.h>
#include <unistd.h>
#ifdef __APPLE__
#include <mach-o/dyld.h>
#endif
typedef int sock_t;
#define INVALID_SOCK (-1)
#define close_sock close
#endif

#include <ctype.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#define MAGIC_STR "LSBYSA01"
#define MAGIC_LEN 8
#define MAX_PATH_BUF 4096
#define RECV_BUF_SIZE 16384

typedef struct {
    char* path;
    char* content_type;
    int is_gzip;
    uint64_t offset;
    uint64_t size;
} ArchiveEntry;

typedef struct {
    int enabled;
    char exe_path[MAX_PATH_BUF];
    uint64_t archive_base;
    ArchiveEntry* entries;
    size_t entry_count;
} EmbeddedArchive;

static EmbeddedArchive g_archive = {0};
static char g_root_dir[MAX_PATH_BUF] = {0};

static uint32_t read_u32_le(const uint8_t* p) {
    return (uint32_t)p[0] | ((uint32_t)p[1] << 8) | ((uint32_t)p[2] << 16) | ((uint32_t)p[3] << 24);
}

static uint64_t read_u64_le(const uint8_t* p) {
    uint64_t lo = read_u32_le(p);
    uint64_t hi = read_u32_le(p + 4);
    return lo | (hi << 32);
}

static int file_seek64(FILE* f, uint64_t offset, int origin) {
#ifdef _WIN32
    return _fseeki64(f, (__int64)offset, origin);
#else
    return fseeko(f, (off_t)offset, origin);
#endif
}

static uint64_t file_tell64(FILE* f) {
#ifdef _WIN32
    __int64 pos = _ftelli64(f);
    return pos < 0 ? 0 : (uint64_t)pos;
#else
    off_t pos = ftello(f);
    return pos < 0 ? 0 : (uint64_t)pos;
#endif
}

static int get_executable_path(char* out, size_t cap) {
#ifdef _WIN32
    DWORD len = GetModuleFileNameA(NULL, out, (DWORD)cap);
    return (len > 0 && len < cap) ? 1 : 0;
#elif defined(__APPLE__)
    uint32_t size = (uint32_t)cap;
    return _NSGetExecutablePath(out, &size) == 0 ? 1 : 0;
#else
    ssize_t len = readlink("/proc/self/exe", out, cap - 1);
    if (len <= 0 || (size_t)len >= cap) return 0;
    out[len] = '\0';
    return 1;
#endif
}

static void get_parent_dir(const char* file_path, char* out, size_t cap) {
    snprintf(out, cap, "%s", file_path);
    size_t len = strlen(out);
    while (len > 0) {
        if (out[len - 1] == '/' || out[len - 1] == '\\') {
            out[len - 1] = '\0';
            return;
        }
        len--;
    }
    snprintf(out, cap, ".");
}

static char* dup_str(const char* s) {
    size_t len = strlen(s);
    char* p = (char*)malloc(len + 1);
    if (p) memcpy(p, s, len + 1);
    return p;
}

static int load_embedded_archive(void) {
    if (!get_executable_path(g_archive.exe_path, sizeof(g_archive.exe_path))) return 0;
    FILE* f = fopen(g_archive.exe_path, "rb");
    if (!f) return 0;

    if (file_seek64(f, 0, SEEK_END) != 0) {
        fclose(f);
        return 0;
    }
    uint64_t file_size = file_tell64(f);
    if (file_size < 16) {
        fclose(f);
        return 0;
    }

    uint8_t footer[16];
    if (file_seek64(f, file_size - 16, SEEK_SET) != 0 || fread(footer, 1, 16, f) != 16) {
        fclose(f);
        return 0;
    }
    if (memcmp(footer + 8, MAGIC_STR, MAGIC_LEN) != 0) {
        fclose(f);
        return 0;
    }

    uint64_t base = read_u64_le(footer);
    if (base + 4 > file_size - 16) {
        fclose(f);
        return 0;
    }

    uint8_t len_buf[4];
    if (file_seek64(f, base, SEEK_SET) != 0 || fread(len_buf, 1, 4, f) != 4) {
        fclose(f);
        return 0;
    }
    uint32_t index_len = read_u32_le(len_buf);
    if (index_len == 0 || base + 4 + index_len > file_size - 16) {
        fclose(f);
        return 0;
    }

    char* index_buf = (char*)malloc((size_t)index_len + 1);
    if (!index_buf) {
        fclose(f);
        return 0;
    }
    if (fread(index_buf, 1, index_len, f) != index_len) {
        free(index_buf);
        fclose(f);
        return 0;
    }
    index_buf[index_len] = '\0';
    fclose(f);

    size_t cap = 64;
    g_archive.entries = (ArchiveEntry*)calloc(cap, sizeof(ArchiveEntry));
    g_archive.entry_count = 0;
    g_archive.archive_base = base;

    char* line = index_buf;
    while (line && *line) {
        char* next = strchr(line, '\n');
        if (next) *next++ = '\0';

        size_t line_len = strlen(line);
        if (line_len > 0 && line[line_len - 1] == '\r') line[line_len - 1] = '\0';
        if (*line == '\0') {
            line = next;
            continue;
        }

        char* t1 = strchr(line, '\t');
        char* t2 = t1 ? strchr(t1 + 1, '\t') : NULL;
        char* t3 = t2 ? strchr(t2 + 1, '\t') : NULL;
        char* t4 = t3 ? strchr(t3 + 1, '\t') : NULL;
        if (t1 && t2 && t3 && t4) {
            *t1 = '\0';
            *t2 = '\0';
            *t3 = '\0';
            *t4 = '\0';

            if (g_archive.entry_count >= cap) {
                cap *= 2;
                g_archive.entries = (ArchiveEntry*)realloc(g_archive.entries, cap * sizeof(ArchiveEntry));
            }
            ArchiveEntry* e = &g_archive.entries[g_archive.entry_count++];
            e->path = dup_str(line);
            e->content_type = dup_str(t1 + 1);
            e->is_gzip = atoi(t2 + 1);
            e->offset = strtoull(t3 + 1, NULL, 10);
            e->size = strtoull(t4 + 1, NULL, 10);
        }
        line = next;
    }

    free(index_buf);
    g_archive.enabled = g_archive.entry_count > 0;
    return g_archive.enabled;
}

static const ArchiveEntry* find_archive_entry(const char* req_path) {
    for (size_t i = 0; i < g_archive.entry_count; i++) {
        if (strcmp(g_archive.entries[i].path, req_path) == 0) {
            return &g_archive.entries[i];
        }
    }
    return NULL;
}

static const char* guess_content_type(const char* path) {
    const char* dot = strrchr(path, '.');
    if (!dot) return "application/octet-stream";
    if (strcmp(dot, ".html") == 0 || strcmp(dot, ".htm") == 0) return "text/html; charset=utf-8";
    if (strcmp(dot, ".js") == 0 || strcmp(dot, ".mjs") == 0) return "text/javascript; charset=utf-8";
    if (strcmp(dot, ".css") == 0) return "text/css; charset=utf-8";
    if (strcmp(dot, ".json") == 0) return "application/json; charset=utf-8";
    if (strcmp(dot, ".wasm") == 0) return "application/wasm";
    if (strcmp(dot, ".sig") == 0 || strcmp(dot, ".txt") == 0) return "text/plain; charset=utf-8";
    if (strcmp(dot, ".svg") == 0) return "image/svg+xml";
    if (strcmp(dot, ".png") == 0) return "image/png";
    if (strcmp(dot, ".jpg") == 0 || strcmp(dot, ".jpeg") == 0) return "image/jpeg";
    if (strcmp(dot, ".ico") == 0) return "image/x-icon";
    if (strcmp(dot, ".woff2") == 0) return "font/woff2";
    return "application/octet-stream";
}

static int has_parcel_hash(const char* path) {
    const char* slash = strrchr(path, '/');
    const char* name = slash ? slash + 1 : path;
    size_t len = strlen(name);
    for (size_t i = 0; i + 9 < len; i++) {
        if (name[i] == '.' && name[i + 9] == '.') {
            int ok = 1;
            for (size_t j = 1; j <= 8; j++) {
                char c = name[i + j];
                if (!((c >= '0' && c <= '9') || (c >= 'a' && c <= 'f'))) {
                    ok = 0;
                    break;
                }
            }
            if (ok) return 1;
        }
    }
    return 0;
}

static int url_decode(const char* src, char* dst, size_t cap) {
    size_t di = 0;
    for (size_t si = 0; src[si] && di + 1 < cap; si++) {
        if (src[si] == '%' && isxdigit((unsigned char)src[si + 1]) && isxdigit((unsigned char)src[si + 2])) {
            char hex[3] = {src[si + 1], src[si + 2], '\0'};
            dst[di++] = (char)strtol(hex, NULL, 16);
            si += 2;
        } else {
            dst[di++] = src[si];
        }
    }
    dst[di] = '\0';
    return 1;
}

static int sanitize_url_path(const char* raw_url, char* out_path, size_t cap) {
    char clean[MAX_PATH_BUF];
    size_t len = 0;
    while (raw_url[len] && raw_url[len] != '?' && raw_url[len] != '#' && len + 1 < sizeof(clean)) {
        clean[len] = raw_url[len];
        len++;
    }
    clean[len] = '\0';

    char decoded[MAX_PATH_BUF];
    url_decode(clean, decoded, sizeof(decoded));

    if (decoded[0] != '/') return 0;
    if (strstr(decoded, "..") != NULL || strchr(decoded, '\\') != NULL) return 0;

    size_t dlen = strlen(decoded);
    if (dlen > 0 && decoded[dlen - 1] == '/') {
        snprintf(out_path, cap, "%sindex.html", decoded);
    } else {
        snprintf(out_path, cap, "%s", decoded);
    }
    return 1;
}

static int send_all(sock_t sock, const char* data, size_t len) {
    size_t sent = 0;
    while (sent < len) {
        int n = send(sock, data + sent, (int)(len - sent), 0);
        if (n <= 0) return 0;
        sent += (size_t)n;
    }
    return 1;
}

static void send_error(sock_t sock, int code, const char* status, const char* msg) {
    char header[512];
    int body_len = (int)strlen(msg);
    int hlen = snprintf(header, sizeof(header),
                        "HTTP/1.1 %d %s\r\n"
                        "Content-Type: text/plain; charset=utf-8\r\n"
                        "Content-Length: %d\r\n"
                        "Connection: close\r\n\r\n",
                        code, status, body_len);
    send_all(sock, header, (size_t)hlen);
    send_all(sock, msg, (size_t)body_len);
}

static void handle_client(sock_t client) {
    char buf[RECV_BUF_SIZE];
    int received = recv(client, buf, sizeof(buf) - 1, 0);
    if (received <= 0) {
        close_sock(client);
        return;
    }
    buf[received] = '\0';

    char method[16] = {0};
    char raw_url[MAX_PATH_BUF] = {0};
    if (sscanf(buf, "%15s %4095s", method, raw_url) != 2) {
        send_error(client, 400, "Bad Request", "Bad Request");
        close_sock(client);
        return;
    }

    int is_head = strcmp(method, "HEAD") == 0;
    if (!is_head && strcmp(method, "GET") != 0) {
        send_error(client, 405, "Method Not Allowed", "Method Not Allowed");
        close_sock(client);
        return;
    }

    char req_path[MAX_PATH_BUF];
    if (!sanitize_url_path(raw_url, req_path, sizeof(req_path))) {
        send_error(client, 403, "Forbidden", "Forbidden");
        close_sock(client);
        return;
    }

    const char* cache_ctrl = has_parcel_hash(req_path) ? "public, max-age=31536000, immutable" : "no-cache";

    if (g_archive.enabled) {
        const ArchiveEntry* entry = find_archive_entry(req_path);
        if (!entry) {
            send_error(client, 404, "Not Found", "Not Found");
            close_sock(client);
            return;
        }

        FILE* f = fopen(g_archive.exe_path, "rb");
        if (!f) {
            send_error(client, 500, "Internal Server Error", "Failed to open archive");
            close_sock(client);
            return;
        }

        char header[1024];
        int hlen = snprintf(header, sizeof(header),
                            "HTTP/1.1 200 OK\r\n"
                            "Content-Type: %s\r\n"
                            "Content-Length: %llu\r\n"
                            "%s"
                            "Cache-Control: %s\r\n"
                            "Connection: close\r\n\r\n",
                            entry->content_type,
                            (unsigned long long)entry->size,
                            entry->is_gzip ? "Content-Encoding: gzip\r\n" : "",
                            cache_ctrl);
        send_all(client, header, (size_t)hlen);

        if (!is_head && entry->size > 0) {
            if (file_seek64(f, g_archive.archive_base + entry->offset, SEEK_SET) == 0) {
                char chunk[32768];
                uint64_t remaining = entry->size;
                while (remaining > 0) {
                    size_t to_read = remaining > sizeof(chunk) ? sizeof(chunk) : (size_t)remaining;
                    size_t n = fread(chunk, 1, to_read, f);
                    if (n == 0) break;
                    if (!send_all(client, chunk, n)) break;
                    remaining -= n;
                }
            }
        }
        fclose(f);
        close_sock(client);
        return;
    }

    char fs_path[MAX_PATH_BUF];
    snprintf(fs_path, sizeof(fs_path), "%s%s", g_root_dir, req_path);
    FILE* f = fopen(fs_path, "rb");
    if (!f) {
        send_error(client, 404, "Not Found", "Not Found");
        close_sock(client);
        return;
    }

    file_seek64(f, 0, SEEK_END);
    uint64_t fsize = file_tell64(f);
    file_seek64(f, 0, SEEK_SET);

    char header[1024];
    int hlen = snprintf(header, sizeof(header),
                        "HTTP/1.1 200 OK\r\n"
                        "Content-Type: %s\r\n"
                        "Content-Length: %llu\r\n"
                        "Cache-Control: %s\r\n"
                        "Connection: close\r\n\r\n",
                        guess_content_type(req_path),
                        (unsigned long long)fsize,
                        cache_ctrl);
    send_all(client, header, (size_t)hlen);

    if (!is_head && fsize > 0) {
        char chunk[32768];
        size_t n;
        while ((n = fread(chunk, 1, sizeof(chunk), f)) > 0) {
            if (!send_all(client, chunk, n)) break;
        }
    }
    fclose(f);
    close_sock(client);
}

#ifdef _WIN32
static DWORD WINAPI client_thread(LPVOID param) {
    sock_t client = (sock_t)(uintptr_t)param;
    handle_client(client);
    return 0;
}
#else
static void* client_thread(void* param) {
    sock_t client = (sock_t)(intptr_t)param;
    handle_client(client);
    return NULL;
}
#endif

static void open_browser(const char* url) {
#ifdef _WIN32
    ShellExecuteA(NULL, "open", url, NULL, NULL, SW_SHOWNORMAL);
#elif defined(__APPLE__)
    char cmd[512];
    snprintf(cmd, sizeof(cmd), "open \"%s\"", url);
    (void)system(cmd);
#else
    char cmd[512];
    snprintf(cmd, sizeof(cmd), "xdg-open \"%s\" >/dev/null 2>&1 &", url);
    (void)system(cmd);
#endif
}

static uint32_t fnv1a_hash(const char* s) {
    uint32_t h = 2166136261u;
    while (*s) {
        h ^= (uint8_t)(*s++);
        h *= 16777619u;
    }
    return h;
}

static uint16_t derive_default_port(void) {
    if (g_archive.enabled && g_archive.entry_count > 0) {
        uint32_t h = 2166136261u;
        for (size_t i = 0; i < g_archive.entry_count; i++) {
            uint32_t eh = fnv1a_hash(g_archive.entries[i].path);
            h ^= eh;
            h *= 16777619u;
        }
        return (uint16_t)(30000u + (h % 25000u));
    }
    return (uint16_t)(30000u + (fnv1a_hash(g_root_dir) % 25000u));
}

int main(int argc, char** argv) {
    int port = -1;
    int no_open = 0;
    const char* custom_dir = NULL;

    for (int i = 1; i < argc; i++) {
        if (strcmp(argv[i], "--port") == 0 && i + 1 < argc) {
            port = atoi(argv[++i]);
        } else if (strcmp(argv[i], "--dir") == 0 && i + 1 < argc) {
            custom_dir = argv[++i];
        } else if (strcmp(argv[i], "--no-open") == 0) {
            no_open = 1;
        }
    }

    if (!load_embedded_archive()) {
        if (custom_dir) {
            snprintf(g_root_dir, sizeof(g_root_dir), "%s", custom_dir);
        } else {
            char exe_path[MAX_PATH_BUF];
            char exe_dir[MAX_PATH_BUF];
            if (get_executable_path(exe_path, sizeof(exe_path))) {
                get_parent_dir(exe_path, exe_dir, sizeof(exe_dir));
                snprintf(g_root_dir, sizeof(g_root_dir), "%s/www", exe_dir);
            } else {
                snprintf(g_root_dir, sizeof(g_root_dir), "./www");
            }
        }
    }

#ifdef _WIN32
    WSADATA wsa;
    if (WSAStartup(MAKEWORD(2, 2), &wsa) != 0) {
        fprintf(stderr, "WSAStartup failed\n");
        return 1;
    }
#endif

    sock_t server = socket(AF_INET, SOCK_STREAM, 0);
    if (server == INVALID_SOCK) {
        fprintf(stderr, "socket() failed\n");
        return 1;
    }

    int opt = 1;
    setsockopt(server, SOL_SOCKET, SO_REUSEADDR, (const char*)&opt, sizeof(opt));

    struct sockaddr_in addr;
    memset(&addr, 0, sizeof(addr));
    addr.sin_family = AF_INET;
    addr.sin_addr.s_addr = htonl(INADDR_LOOPBACK);

    int bound = 0;
    if (port >= 0) {
        addr.sin_port = htons((uint16_t)port);
        if (bind(server, (struct sockaddr*)&addr, sizeof(addr)) == 0) {
            bound = 1;
        }
    } else {
        /* 使用基于内容派生的确定性端口, 保证每次双击启动 Origin 一致从而保留 IndexedDB 数据 */
        uint16_t base_port = derive_default_port();
        for (uint16_t offset = 0; offset < 20; offset++) {
            addr.sin_port = htons((uint16_t)(base_port + offset));
            if (bind(server, (struct sockaddr*)&addr, sizeof(addr)) == 0) {
                bound = 1;
                break;
            }
        }
        if (!bound) {
            addr.sin_port = 0;
            if (bind(server, (struct sockaddr*)&addr, sizeof(addr)) == 0) {
                bound = 1;
            }
        }
    }

    if (!bound) {
        fprintf(stderr, "bind() failed on port %d\n", port);
        close_sock(server);
        return 1;
    }

    socklen_t addr_len = sizeof(addr);
    if (getsockname(server, (struct sockaddr*)&addr, &addr_len) == 0) {
        port = ntohs(addr.sin_port);
    }

    if (listen(server, 64) != 0) {
        fprintf(stderr, "listen() failed\n");
        close_sock(server);
        return 1;
    }

    char url[128];
    snprintf(url, sizeof(url), "http://127.0.0.1:%d/", port);
    printf("Standalone server running at %s\n", url);
    printf("Mode: %s\n", g_archive.enabled ? "Embedded Archive (LSBYSA01)" : g_root_dir);
    printf("Close this window or press Ctrl+C to stop.\n");
    fflush(stdout);

    if (!no_open) {
        open_browser(url);
    }

    for (;;) {
        sock_t client = accept(server, NULL, NULL);
        if (client == INVALID_SOCK) continue;
#ifdef _WIN32
        HANDLE h = CreateThread(NULL, 0, client_thread, (LPVOID)(uintptr_t)client, 0, NULL);
        if (h) CloseHandle(h);
        else close_sock(client);
#else
        pthread_t tid;
        if (pthread_create(&tid, NULL, client_thread, (void*)(intptr_t)client) == 0) {
            pthread_detach(tid);
        } else {
            close_sock(client);
        }
#endif
    }

    return 0;
}
