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
#include <signal.h>
#include <sys/socket.h>
#include <sys/stat.h>
#include <sys/time.h>
#include <unistd.h>
#ifdef __APPLE__
#include <mach-o/dyld.h>
#endif
typedef int sock_t;
#define INVALID_SOCK (-1)
#define close_sock close
#endif

#include <ctype.h>
#include <errno.h>
#include <limits.h>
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
    uint64_t archive_end;
    ArchiveEntry* entries;
    size_t entry_count;
} EmbeddedArchive;

static EmbeddedArchive g_archive = {0};
static char g_root_dir[MAX_PATH_BUF] = {0};
static uint16_t g_bound_port = 0;

static FILE* open_file_utf8(const char* utf8_path, const char* mode) {
#ifdef _WIN32
    int wpath_len = MultiByteToWideChar(CP_UTF8, 0, utf8_path, -1, NULL, 0);
    int wmode_len = MultiByteToWideChar(CP_UTF8, 0, mode, -1, NULL, 0);
    if (wpath_len <= 0 || wmode_len <= 0) return NULL;
    wchar_t* wpath = (wchar_t*)malloc((size_t)wpath_len * sizeof(wchar_t));
    wchar_t* wmode = (wchar_t*)malloc((size_t)wmode_len * sizeof(wchar_t));
    if (!wpath || !wmode) {
        free(wpath);
        free(wmode);
        return NULL;
    }
    MultiByteToWideChar(CP_UTF8, 0, utf8_path, -1, wpath, wpath_len);
    MultiByteToWideChar(CP_UTF8, 0, mode, -1, wmode, wmode_len);
    FILE* f = _wfopen(wpath, wmode);
    free(wpath);
    free(wmode);
    return f;
#else
    return fopen(utf8_path, mode);
#endif
}

static int parse_u64_strict(const char* s, uint64_t* out) {
    if (!s || *s < '0' || *s > '9') return 0;
    errno = 0;
    char* end = NULL;
    unsigned long long val = strtoull(s, &end, 10);
    if (errno == ERANGE || end == s || *end != '\0') return 0;
    *out = (uint64_t)val;
    return 1;
}

static void free_archive_entries(void) {
    if (g_archive.entries) {
        for (size_t i = 0; i < g_archive.entry_count; i++) {
            free(g_archive.entries[i].path);
            free(g_archive.entries[i].content_type);
        }
        free(g_archive.entries);
        g_archive.entries = NULL;
    }
    g_archive.entry_count = 0;
}

static int is_regular_file_utf8(const char* utf8_path) {
#ifdef _WIN32
    int wlen = MultiByteToWideChar(CP_UTF8, 0, utf8_path, -1, NULL, 0);
    if (wlen <= 0) return 0;
    wchar_t* wpath = (wchar_t*)malloc((size_t)wlen * sizeof(wchar_t));
    if (!wpath) return 0;
    MultiByteToWideChar(CP_UTF8, 0, utf8_path, -1, wpath, wlen);
    DWORD attr = GetFileAttributesW(wpath);
    free(wpath);
    if (attr == INVALID_FILE_ATTRIBUTES) return 0;
    return (attr & FILE_ATTRIBUTE_DIRECTORY) == 0;
#else
    struct stat st;
    if (stat(utf8_path, &st) != 0) return 0;
    return S_ISREG(st.st_mode);
#endif
}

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
    wchar_t wbuf[MAX_PATH_BUF];
    DWORD wlen = GetModuleFileNameW(NULL, wbuf, MAX_PATH_BUF);
    if (wlen == 0 || wlen >= MAX_PATH_BUF) return 0;
    int ulen = WideCharToMultiByte(CP_UTF8, 0, wbuf, (int)wlen, out, (int)cap - 1, NULL, NULL);
    if (ulen <= 0 || (size_t)ulen >= cap) return 0;
    out[ulen] = '\0';
    return 1;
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
    if (!get_executable_path(g_archive.exe_path, sizeof(g_archive.exe_path))) {
        fprintf(stderr, "Failed to resolve executable path\n");
        return -1;
    }
    FILE* f = open_file_utf8(g_archive.exe_path, "rb");
    if (!f) {
        fprintf(stderr, "Failed to open executable file: %s\n", g_archive.exe_path);
        return -1;
    }

    if (file_seek64(f, 0, SEEK_END) != 0) {
        fclose(f);
        return -1;
    }
    uint64_t file_size = file_tell64(f);
    if (file_size < 20) {
        fclose(f);
        return 0;
    }

    uint8_t footer[16];
    if (file_seek64(f, file_size - 16, SEEK_SET) != 0 || fread(footer, 1, 16, f) != 16) {
        fclose(f);
        return -1;
    }
    if (memcmp(footer + 8, MAGIC_STR, MAGIC_LEN) != 0) {
        fclose(f);
        return 0;
    }

    uint64_t base = read_u64_le(footer);
    if (base > file_size - 20) {
        fprintf(stderr, "Corrupted embedded archive header offset\n");
        fclose(f);
        return -1;
    }

    uint8_t len_buf[4];
    if (file_seek64(f, base, SEEK_SET) != 0 || fread(len_buf, 1, 4, f) != 4) {
        fprintf(stderr, "Failed to read embedded archive index length\n");
        fclose(f);
        return -1;
    }
    uint32_t index_len = read_u32_le(len_buf);
    if (index_len == 0 || (uint64_t)index_len > file_size - 20 - base) {
        fprintf(stderr, "Corrupted embedded archive index length\n");
        fclose(f);
        return -1;
    }

    char* index_buf = (char*)malloc((size_t)index_len + 1);
    if (!index_buf) {
        fclose(f);
        return -1;
    }
    if (fread(index_buf, 1, index_len, f) != index_len) {
        free(index_buf);
        fclose(f);
        return -1;
    }
    index_buf[index_len] = '\0';
    fclose(f);

    size_t cap = 64;
    g_archive.entries = (ArchiveEntry*)calloc(cap, sizeof(ArchiveEntry));
    if (!g_archive.entries) {
        free(index_buf);
        return -1;
    }
    g_archive.entry_count = 0;
    g_archive.archive_base = base;
    g_archive.archive_end = file_size - 16;
    uint64_t archive_total_size = g_archive.archive_end - g_archive.archive_base;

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
        if (!t1 || !t2 || !t3 || !t4) {
            free_archive_entries();
            free(index_buf);
            return -1;
        }
        *t1 = '\0';
        *t2 = '\0';
        *t3 = '\0';
        *t4 = '\0';

        uint64_t entry_offset = 0;
        uint64_t entry_size = 0;
        if (!parse_u64_strict(t3 + 1, &entry_offset) || !parse_u64_strict(t4 + 1, &entry_size) ||
            entry_offset > archive_total_size || entry_size > archive_total_size - entry_offset) {
            free_archive_entries();
            free(index_buf);
            return -1;
        }

        if (g_archive.entry_count >= cap) {
            if (cap > SIZE_MAX / 2 / sizeof(ArchiveEntry)) {
                free_archive_entries();
                free(index_buf);
                return -1;
            }
            size_t new_cap = cap * 2;
            ArchiveEntry* grown = (ArchiveEntry*)realloc(g_archive.entries, new_cap * sizeof(ArchiveEntry));
            if (!grown) {
                free_archive_entries();
                free(index_buf);
                return -1;
            }
            g_archive.entries = grown;
            cap = new_cap;
        }
        char* ep = dup_str(line);
        char* ct = dup_str(t1 + 1);
        if (!ep || !ct) {
            free(ep);
            free(ct);
            free_archive_entries();
            free(index_buf);
            return -1;
        }
        ArchiveEntry* e = &g_archive.entries[g_archive.entry_count++];
        e->path = ep;
        e->content_type = ct;
        e->is_gzip = atoi(t2 + 1);
        e->offset = entry_offset;
        e->size = entry_size;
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
    for (size_t si = 0; src[si]; si++) {
        if (di + 1 >= cap) return 0;
        if (src[si] == '%' && isxdigit((unsigned char)src[si + 1]) && isxdigit((unsigned char)src[si + 2])) {
            char hex[3] = {src[si + 1], src[si + 2], '\0'};
            long ch = strtol(hex, NULL, 16);
            if (ch == 0) return 0;
            dst[di++] = (char)ch;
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
    while (raw_url[len] && raw_url[len] != '?' && raw_url[len] != '#') {
        if (len + 1 >= sizeof(clean)) return 0;
        clean[len] = raw_url[len];
        len++;
    }
    clean[len] = '\0';

    char decoded[MAX_PATH_BUF];
    if (!url_decode(clean, decoded, sizeof(decoded))) return 0;

    if (decoded[0] != '/') return 0;
    if (strstr(decoded, "..") != NULL || strchr(decoded, '\\') != NULL) return 0;

    size_t dlen = strlen(decoded);
    int n = 0;
    if (dlen > 0 && decoded[dlen - 1] == '/') {
        n = snprintf(out_path, cap, "%sindex.html", decoded);
    } else {
        n = snprintf(out_path, cap, "%s", decoded);
    }
    if (n < 0 || (size_t)n >= cap) return 0;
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
    if (hlen < 0 || (size_t)hlen >= sizeof(header)) return;
    send_all(sock, header, (size_t)hlen);
    send_all(sock, msg, (size_t)body_len);
}

static int ascii_strncasecmp(const char* a, const char* b, size_t n) {
    for (size_t i = 0; i < n; i++) {
        unsigned char ca = (unsigned char)a[i];
        unsigned char cb = (unsigned char)b[i];
        if (ca >= 'A' && ca <= 'Z') ca = (unsigned char)(ca - 'A' + 'a');
        if (cb >= 'A' && cb <= 'Z') cb = (unsigned char)(cb - 'A' + 'a');
        if (ca != cb) return (int)ca - (int)cb;
        if (ca == '\0') return 0;
    }
    return 0;
}

static int validate_host_header(const char* req) {
    const char* p = strstr(req, "\r\n");
    if (!p) return 0;
    p += 2;
    int host_valid = 0;
    while (*p && !(p[0] == '\r' && p[1] == '\n')) {
        const char* line_end = strstr(p, "\r\n");
        if (!line_end) line_end = p + strlen(p);
        if ((size_t)(line_end - p) >= 5 && ascii_strncasecmp(p, "Host:", 5) == 0) {
            if (host_valid) return 0;
            const char* val = p + 5;
            while (val < line_end && (*val == ' ' || *val == '\t')) val++;
            const char* val_end = line_end;
            while (val_end > val && (val_end[-1] == ' ' || val_end[-1] == '\t')) val_end--;
            size_t vlen = (size_t)(val_end - val);

            char expected_ip[64];
            char expected_lh[64];
            snprintf(expected_ip, sizeof(expected_ip), "127.0.0.1:%u", (unsigned)g_bound_port);
            snprintf(expected_lh, sizeof(expected_lh), "localhost:%u", (unsigned)g_bound_port);
            int ok = (vlen == strlen(expected_ip) && ascii_strncasecmp(val, expected_ip, vlen) == 0) ||
                     (vlen == strlen(expected_lh) && ascii_strncasecmp(val, expected_lh, vlen) == 0);
            if (!ok && g_bound_port == 80) {
                ok = (vlen == 9 && ascii_strncasecmp(val, "127.0.0.1", 9) == 0) ||
                     (vlen == 9 && ascii_strncasecmp(val, "localhost", 9) == 0);
            }
            if (!ok) return 0;
            host_valid = 1;
        }
        p = (*line_end) ? (line_end + 2) : line_end;
    }
    return host_valid;
}

static void set_recv_timeout(sock_t sock, int timeout_ms) {
#ifdef _WIN32
    DWORD tv = (DWORD)timeout_ms;
    setsockopt(sock, SOL_SOCKET, SO_RCVTIMEO, (const char*)&tv, sizeof(tv));
#else
    struct timeval tv;
    tv.tv_sec = timeout_ms / 1000;
    tv.tv_usec = (timeout_ms % 1000) * 1000;
    setsockopt(sock, SOL_SOCKET, SO_RCVTIMEO, (const char*)&tv, sizeof(tv));
#endif
}

static void handle_client(sock_t client) {
    set_recv_timeout(client, 5000);
    char buf[RECV_BUF_SIZE];
    size_t total = 0;
    int header_complete = 0;
    while (total < sizeof(buf) - 1) {
        int received = recv(client, buf + total, (int)(sizeof(buf) - 1 - total), 0);
        if (received <= 0) {
            close_sock(client);
            return;
        }
        total += (size_t)received;
        buf[total] = '\0';
        if (strstr(buf, "\r\n\r\n") != NULL) {
            header_complete = 1;
            break;
        }
    }
    if (!header_complete) {
        send_error(client, 400, "Bad Request", "Incomplete or oversized HTTP headers");
        close_sock(client);
        return;
    }

    if (!validate_host_header(buf)) {
        send_error(client, 403, "Forbidden", "Invalid Host header");
        close_sock(client);
        return;
    }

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

        FILE* f = open_file_utf8(g_archive.exe_path, "rb");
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
        if (hlen < 0 || (size_t)hlen >= sizeof(header)) {
            fclose(f);
            send_error(client, 500, "Internal Server Error", "Response header too large");
            close_sock(client);
            return;
        }
        send_all(client, header, (size_t)hlen);

        if (!is_head && entry->size > 0) {
            if (file_seek64(f, g_archive.archive_base + entry->offset, SEEK_SET) == 0) {
                char chunk[8192];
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
    int plen = snprintf(fs_path, sizeof(fs_path), "%s%s", g_root_dir, req_path);
    if (plen < 0 || (size_t)plen >= sizeof(fs_path) || !is_regular_file_utf8(fs_path)) {
        send_error(client, 404, "Not Found", "Not Found");
        close_sock(client);
        return;
    }
    FILE* f = open_file_utf8(fs_path, "rb");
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
    if (hlen < 0 || (size_t)hlen >= sizeof(header)) {
        fclose(f);
        send_error(client, 500, "Internal Server Error", "Response header too large");
        close_sock(client);
        return;
    }
    send_all(client, header, (size_t)hlen);

    if (!is_head && fsize > 0) {
        char chunk[8192];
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

static void build_portable_data_dir(char* out, size_t out_size) {
    char exe_path[MAX_PATH_BUF];
    if (!get_executable_path(exe_path, sizeof(exe_path))) {
        snprintf(out, out_size, "./standalone-data");
        return;
    }
#ifdef _WIN32
    size_t len = strlen(exe_path);
    if (len > 4 && ascii_strncasecmp(exe_path + len - 4, ".exe", 4) == 0) {
        exe_path[len - 4] = '\0';
    }
#endif
    snprintf(out, out_size, "%s-data", exe_path);
}

#ifdef _WIN32
static int try_launch_chromium_win(const char* browser_utf8, const char* data_dir_utf8, const char* url) {
    char cmd_utf8[MAX_PATH_BUF * 2 + 256];
    int n = snprintf(
        cmd_utf8,
        sizeof(cmd_utf8),
        "\"%s\" --user-data-dir=\"%s\" --no-first-run --no-default-browser-check --app=%s",
        browser_utf8,
        data_dir_utf8,
        url);
    if (n < 0 || (size_t)n >= sizeof(cmd_utf8)) return 0;
    int wlen = MultiByteToWideChar(CP_UTF8, 0, cmd_utf8, -1, NULL, 0);
    if (wlen <= 0) return 0;
    wchar_t* wcmd = (wchar_t*)malloc((size_t)wlen * sizeof(wchar_t));
    if (!wcmd) return 0;
    MultiByteToWideChar(CP_UTF8, 0, cmd_utf8, -1, wcmd, wlen);
    STARTUPINFOW si;
    PROCESS_INFORMATION pi;
    memset(&si, 0, sizeof(si));
    memset(&pi, 0, sizeof(pi));
    si.cb = sizeof(si);
    BOOL ok = CreateProcessW(NULL, wcmd, NULL, NULL, FALSE, 0, NULL, NULL, &si, &pi);
    free(wcmd);
    if (!ok) return 0;
    CloseHandle(pi.hThread);
    CloseHandle(pi.hProcess);
    return 1;
}

static int file_exists_utf8(const char* utf8_path) {
    int wlen = MultiByteToWideChar(CP_UTF8, 0, utf8_path, -1, NULL, 0);
    if (wlen <= 0) return 0;
    wchar_t* wpath = (wchar_t*)malloc((size_t)wlen * sizeof(wchar_t));
    if (!wpath) return 0;
    MultiByteToWideChar(CP_UTF8, 0, utf8_path, -1, wpath, wlen);
    DWORD attrs = GetFileAttributesW(wpath);
    free(wpath);
    return (attrs != INVALID_FILE_ATTRIBUTES && (attrs & FILE_ATTRIBUTE_DIRECTORY) == 0);
}
#else
static int try_spawn_chromium_posix(const char* browser, const char* data_dir, const char* url, int use_path) {
    char arg_dir[MAX_PATH_BUF + 32];
    char arg_app[256];
    snprintf(arg_dir, sizeof(arg_dir), "--user-data-dir=%s", data_dir);
    snprintf(arg_app, sizeof(arg_app), "--app=%s", url);
    pid_t pid = fork();
    if (pid < 0) return 0;
    if (pid == 0) {
        (void)freopen("/dev/null", "r", stdin);
        (void)freopen("/dev/null", "w", stdout);
        (void)freopen("/dev/null", "w", stderr);
        const char* argv_exec[] = {
            browser,
            arg_dir,
            "--no-first-run",
            "--no-default-browser-check",
            arg_app,
            NULL,
        };
        if (use_path) {
            execvp(browser, (char* const*)argv_exec);
        } else {
            execv(browser, (char* const*)argv_exec);
        }
        _exit(127);
    }
    return 1;
}
#endif

static int open_browser(const char* url, int system_browser, const char* data_dir) {
#ifdef _WIN32
    if (!system_browser) {
        const char* env_specs[][2] = {
            {"ProgramFiles(x86)", "\\Microsoft\\Edge\\Application\\msedge.exe"},
            {"ProgramFiles", "\\Microsoft\\Edge\\Application\\msedge.exe"},
            {"LocalAppData", "\\Microsoft\\Edge\\Application\\msedge.exe"},
            {"ProgramFiles", "\\Google\\Chrome\\Application\\chrome.exe"},
            {"ProgramFiles(x86)", "\\Google\\Chrome\\Application\\chrome.exe"},
            {"LocalAppData", "\\Google\\Chrome\\Application\\chrome.exe"},
        };
        for (size_t i = 0; i < sizeof(env_specs) / sizeof(env_specs[0]); i++) {
            const char* base = getenv(env_specs[i][0]);
            if (!base || !*base) continue;
            char candidate[MAX_PATH_BUF];
            int n = snprintf(candidate, sizeof(candidate), "%s%s", base, env_specs[i][1]);
            if (n > 0 && (size_t)n < sizeof(candidate) && file_exists_utf8(candidate)) {
                if (try_launch_chromium_win(candidate, data_dir, url)) return 1;
            }
        }
        return 0;
    }
    ShellExecuteA(NULL, "open", url, NULL, NULL, SW_SHOWNORMAL);
    return 1;
#elif defined(__APPLE__)
    if (!system_browser) {
        const char* mac_browsers[] = {
            "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
            "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge",
            "/Applications/Chromium.app/Contents/MacOS/Chromium",
        };
        for (size_t i = 0; i < sizeof(mac_browsers) / sizeof(mac_browsers[0]); i++) {
            if (access(mac_browsers[i], X_OK) == 0) {
                if (try_spawn_chromium_posix(mac_browsers[i], data_dir, url, 0)) return 1;
            }
        }
        return 0;
    }
    char cmd[512];
    snprintf(cmd, sizeof(cmd), "open \"%s\"", url);
    (void)system(cmd);
    return 1;
#else
    if (!system_browser) {
        const char* linux_browsers[] = {
            "google-chrome",
            "chromium",
            "chromium-browser",
            "microsoft-edge",
        };
        const char* path_env = getenv("PATH");
        if (path_env && *path_env) {
            for (size_t i = 0; i < sizeof(linux_browsers) / sizeof(linux_browsers[0]); i++) {
                char path_copy[MAX_PATH_BUF];
                snprintf(path_copy, sizeof(path_copy), "%s", path_env);
                char* saveptr = NULL;
                for (char* dir = strtok_r(path_copy, ":", &saveptr); dir != NULL; dir = strtok_r(NULL, ":", &saveptr)) {
                    char candidate[MAX_PATH_BUF];
                    snprintf(candidate, sizeof(candidate), "%s/%s", dir, linux_browsers[i]);
                    if (access(candidate, X_OK) == 0) {
                        if (try_spawn_chromium_posix(candidate, data_dir, url, 0)) return 1;
                    }
                }
            }
        }
        return 0;
    }
    char cmd[512];
    snprintf(cmd, sizeof(cmd), "xdg-open \"%s\" >/dev/null 2>&1 &", url);
    (void)system(cmd);
    return 1;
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

static uint32_t fnv1a_hash_bytes(uint32_t h, const uint8_t* data, size_t len) {
    for (size_t i = 0; i < len; i++) {
        h ^= data[i];
        h *= 16777619u;
    }
    return h;
}

static uint16_t derive_default_port(void) {
    if (g_archive.enabled && g_archive.archive_end > g_archive.archive_base) {
        uint32_t h = 2166136261u;
        FILE* f = open_file_utf8(g_archive.exe_path, "rb");
        if (f) {
            if (file_seek64(f, g_archive.archive_base, SEEK_SET) == 0) {
                uint8_t chunk[32768];
                uint64_t remaining = g_archive.archive_end - g_archive.archive_base;
                while (remaining > 0) {
                    size_t to_read = remaining > sizeof(chunk) ? sizeof(chunk) : (size_t)remaining;
                    size_t n = fread(chunk, 1, to_read, f);
                    if (n == 0) break;
                    h = fnv1a_hash_bytes(h, chunk, n);
                    remaining -= n;
                }
            }
            fclose(f);
            return (uint16_t)(30000u + (h % 25000u));
        }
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
#ifndef _WIN32
    signal(SIGPIPE, SIG_IGN);
#endif
    int port = -1;
    int no_open = 0;
    int system_browser = 0;
    const char* custom_dir = NULL;

    for (int i = 1; i < argc; i++) {
        if (strcmp(argv[i], "--port") == 0 && i + 1 < argc) {
            const char* pstr = argv[++i];
            errno = 0;
            char* end = NULL;
            long pval = strtol(pstr, &end, 10);
            if (errno == ERANGE || end == pstr || *end != '\0' || pval < 1 || pval > 65535) {
                fprintf(stderr, "Invalid port: %s (expected 1..65535)\n", pstr);
                return 1;
            }
            port = (int)pval;
        } else if (strcmp(argv[i], "--dir") == 0 && i + 1 < argc) {
            custom_dir = argv[++i];
        } else if (strcmp(argv[i], "--no-open") == 0) {
            no_open = 1;
        } else if (strcmp(argv[i], "--system-browser") == 0) {
            system_browser = 1;
        }
    }

    int archive_status = load_embedded_archive();
    if (archive_status < 0) {
        fprintf(stderr, "Failed to load embedded archive.\n");
        return 1;
    }
    if (archive_status == 0) {
        if (custom_dir) {
            int dlen = snprintf(g_root_dir, sizeof(g_root_dir), "%s", custom_dir);
            if (dlen < 0 || (size_t)dlen >= sizeof(g_root_dir)) {
                fprintf(stderr, "Directory path too long\n");
                return 1;
            }
            size_t rlen = strlen(g_root_dir);
            while (rlen > 1 && (g_root_dir[rlen - 1] == '/' || g_root_dir[rlen - 1] == '\\')) {
                g_root_dir[--rlen] = '\0';
            }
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
#ifdef _WIN32
    setsockopt(server, SOL_SOCKET, SO_EXCLUSIVEADDRUSE, (const char*)&opt, sizeof(opt));
#else
    setsockopt(server, SOL_SOCKET, SO_REUSEADDR, (const char*)&opt, sizeof(opt));
#endif

    struct sockaddr_in addr;
    memset(&addr, 0, sizeof(addr));
    addr.sin_family = AF_INET;
    addr.sin_addr.s_addr = htonl(INADDR_LOOPBACK);

    int bound = 0;
    uint16_t target_port = (port >= 0) ? (uint16_t)port : derive_default_port();
    addr.sin_port = htons(target_port);
    if (bind(server, (struct sockaddr*)&addr, sizeof(addr)) == 0) {
        bound = 1;
    }

    if (!bound) {
        fprintf(stderr,
                "Port %u is already in use. Close the existing instance or pass --port <port> to bind another port.\n",
                (unsigned)target_port);
        close_sock(server);
        return 1;
    }

    socklen_t addr_len = sizeof(addr);
    if (getsockname(server, (struct sockaddr*)&addr, &addr_len) == 0) {
        port = ntohs(addr.sin_port);
        g_bound_port = (uint16_t)port;
    } else {
        g_bound_port = target_port;
    }

    if (listen(server, 64) != 0) {
        fprintf(stderr, "listen() failed\n");
        close_sock(server);
        return 1;
    }

    char data_dir[MAX_PATH_BUF];
    build_portable_data_dir(data_dir, sizeof(data_dir));

    char url[128];
    snprintf(url, sizeof(url), "http://127.0.0.1:%d/", port);
    printf("Standalone server running at %s\n", url);
    printf("Mode: %s\n", g_archive.enabled ? "Embedded Archive (LSBYSA01)" : g_root_dir);
    if (!system_browser) {
        printf("Portable data dir: %s\n", data_dir);
    }
    printf("Close this window or press Ctrl+C to stop.\n");
    fflush(stdout);

    if (!no_open) {
        if (!open_browser(url, system_browser, data_dir)) {
            fprintf(
                stderr,
                "No Edge / Chrome / Chromium browser found for isolated portable mode.\n"
                "Install Edge/Chrome/Chromium, or pass --system-browser / --no-open to override.\n");
            close_sock(server);
            return 1;
        }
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
