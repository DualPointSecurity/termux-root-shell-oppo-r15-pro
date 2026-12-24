#include <unistd.h>
#include <stdlib.h>
#include <stdio.h>
#include <errno.h>
#include <string.h>
int main(int argc, char **argv) {
    if (argc < 4) return 2;
    fprintf(stderr, "start uid=%d\n", getuid());
    FILE *f = fopen("/proc/self/attr/current", "w");
    fprintf(stderr, "fopen=%p\n", (void*)f);
    if (f) { fprintf(stderr, "wrote=%d\n", fprintf(f, "%s", argv[3])); fclose(f); }
    uid_t u = (uid_t)atoi(argv[1]);
    fprintf(stderr, "setgid=%d\n", setgid(u));
    fprintf(stderr, "setuid=%d errno=%d\n", setuid(u), errno);
    execv(argv[2], &argv[2]);
    fprintf(stderr, "execv: %s\n", strerror(errno));
    return 5;
}
