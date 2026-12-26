/*
 * 采集链路自测靶（不含微信逻辑）。
 *
 * 以 WCDB/SQLCipher 4 的参数形状反复调用 CCKeyDerivationPBKDF：
 *   password = 32 字节固定模式（i*7+3）、salt = 16 字节固定模式（0xa0+i）
 *   prf = kCCPRFHmacAlgSHA512
 * 抓取器若能在断点处读回这两个已知值，说明「重签 + 附加 + 取参」链路可用。
 *
 * 构建：clang -O0 -o /tmp/wxkey_probe probe.c
 * 用法：probe [rounds=256000] [iterations=1] [sleepMs=0]
 */
#include <CommonCrypto/CommonKeyDerivation.h>
#include <stdio.h>
#include <stdlib.h>
#include <unistd.h>

int main(int argc, char **argv) {
  unsigned int rounds = argc > 1 ? (unsigned int)atoi(argv[1]) : 256000;
  int iters = argc > 2 ? atoi(argv[2]) : 1;
  long sleep_ms = argc > 3 ? atol(argv[3]) : 0;
  unsigned char password[32], salt[16], dk[32];
  for (int i = 0; i < 32; i++) password[i] = (unsigned char)(i * 7 + 3);
  for (int i = 0; i < 16; i++) salt[i] = (unsigned char)(0xa0 + i);
  printf("probe pid=%d rounds=%u iters=%d\n", getpid(), rounds, iters);
  fflush(stdout);
  for (int n = 0; n < iters; n++) {
    if (sleep_ms > 0) usleep((useconds_t)(sleep_ms * 1000));
    int r = CCKeyDerivationPBKDF(kCCPBKDF2, (const char *)password, sizeof(password),
                                 salt, sizeof(salt), kCCPRFHmacAlgSHA512, rounds,
                                 dk, sizeof(dk));
    printf("iter=%d r=%d dk=%02x%02x%02x%02x\n", n, r, dk[0], dk[1], dk[2], dk[3]);
    fflush(stdout);
  }
  return 0;
}
