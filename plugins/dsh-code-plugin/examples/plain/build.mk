# *.mk sample (matched by the *.mk pattern).
CC := clang
CFLAGS := -O2 -Wall

hello: hello.c
	$(CC) $(CFLAGS) -o hello hello.c
