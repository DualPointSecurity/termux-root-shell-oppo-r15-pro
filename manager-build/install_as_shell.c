// Run pm as shell uid (2000) with u:r:shell:s0 context to install APKs.
// Must be executed as uid 0 with SELinux permissive.
#include <stdio.h>
#include <unistd.h>
#include <stdlib.h>
#include <errno.h>
#include <string.h>

int main(int argc, char **argv) {
    FILE *f = fopen("/proc/self/attr/current", "w");
    if (f) {
        fprintf(f, "u:r:shell:s0");
        fclose(f);
    }
    if (setgid(2000) != 0 || setuid(2000) != 0) {
        fprintf(stderr, "setuid(shell) failed: %s\n", strerror(errno));
        return 1;
    }
    int explicit = (argc > 1 && argv[1][0] == '/');
    int am = (argc > 1 && strcmp(argv[1], "am") == 0);
    char **args = malloc((size_t)(argc + 2) * sizeof(char *));
    args[0] = explicit ? argv[1] : (am ? "/system/bin/am" : "/system/bin/pm");
    int start = (explicit || am) ? 2 : 1;
    for (int i = start; i < argc; i++) args[i - start + 1] = argv[i];
    args[argc - start + 1] = NULL;
    execv(args[0], args);
    fprintf(stderr, "execv pm failed: %s\n", strerror(errno));
    return 1;
}
