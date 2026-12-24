// Close all descriptors > 2 then exec.
#include <unistd.h>
#include <stdlib.h>
#include <stdio.h>
#include <errno.h>
#include <string.h>
#include <dirent.h>
int main(int argc, char **argv) {
    if (argc < 2) return 0;
    int dfd = -1;
    DIR *d = opendir("/proc/self/fd");
    if (d) {
        dfd = dirfd(d);
        struct dirent *e;
        while ((e = readdir(d))) {
            int fd = atoi(e->d_name);
            if (fd > 2 && fd != dfd) close(fd);
        }
        closedir(d);
    } else {
        for (int fd = 3; fd < 256; fd++) close(fd);
    }
    execv(argv[1], &argv[1]);
    fprintf(stderr, "closefds execv(%s): %s\n", argv[1], strerror(errno));
    return 127;
}
