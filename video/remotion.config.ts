import { Config } from '@remotion/cli/config';
// 用系统 Chrome，避免 Remotion 去下载 headless shell（本机网络下会卡住）
Config.setBrowserExecutable('/Applications/Google Chrome.app/Contents/MacOS/Google Chrome');
Config.setChromiumOpenGlRenderer('angle');
Config.setConcurrency(4);
