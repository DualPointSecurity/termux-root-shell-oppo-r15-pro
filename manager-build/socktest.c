#include <sys/socket.h>
#include <sys/un.h>
#include <unistd.h>
#include <stdio.h>
#include <string.h>
int main(void) {
    int fd = socket(AF_UNIX, SOCK_STREAM, 0);
    struct sockaddr_un a; memset(&a,0,sizeof(a));
    a.sun_family=AF_UNIX; strcpy(a.sun_path,"/data/local/tmp/.rootsh/rootd.sock");
    if (connect(fd,(struct sockaddr*)&a,sizeof(a))<0){perror("connect");return 1;}
    if (write(fd,"STATUS\n",7)!=7){perror("write");return 2;}
    char buf[1024]; ssize_t n=read(fd,buf,sizeof(buf)-1);
    if (n<0){perror("read");return 3;}
    buf[n]=0; printf("RESP(%d): %s\n",(int)n,buf);
    close(fd); return 0;
}
