// Check the rootd Unix socket with a real STATUS request (short timeout).
// Runs as uid 0 with bionic linker; no Termux dependency.
#include <sys/socket.h>
#include <sys/un.h>
#include <unistd.h>
#include <fcntl.h>
#include <signal.h>
#include <stdio.h>
#include <string.h>
#include <poll.h>
#include <errno.h>

static void on_alarm(int sig) { (void)sig; _exit(1); }

int main(int argc, char **argv) {
    const char *path = (argc > 1) ? argv[1] : "/data/local/tmp/.rootsh/rootd.sock";
    signal(SIGALRM, on_alarm);
    alarm(3);
    int fd = socket(AF_UNIX, SOCK_STREAM, 0);
    if (fd < 0) return 2;
    int fl = fcntl(fd, F_GETFL, 0);
    fcntl(fd, F_SETFL, fl | O_NONBLOCK);
    struct sockaddr_un a;
    memset(&a, 0, sizeof(a));
    a.sun_family = AF_UNIX;
    strncpy(a.sun_path, path, sizeof(a.sun_path) - 1);
    int rc = connect(fd, (struct sockaddr *)&a, sizeof(a));
    if (rc < 0 && errno != EINPROGRESS) { close(fd); return 3; }
    struct pollfd p;
    p.fd = fd; p.events = POLLOUT; p.revents = 0;
    if (poll(&p, 1, 1200) <= 0 || (p.revents & POLLERR)) { close(fd); return 4; }
    if (write(fd, "STATUS\n", 7) != 7) { close(fd); return 5; }
    p.events = POLLIN; p.revents = 0;
    if (poll(&p, 1, 1200) <= 0) { close(fd); return 6; }
    char buf[128];
    ssize_t n = read(fd, buf, sizeof(buf) - 1);
    close(fd);
    if (n < 4 || memcmp(buf, "0 ", 2) != 0) return 7;
    return 0;
}
