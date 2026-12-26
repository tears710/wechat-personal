'use strict';
/*
 * 渠道预置目录。对齐业界通行做法（LiteLLM / Cherry Studio / Cline 的 provider 列表）：
 * 一个渠道 = 一种协议 + 一个自带版本前缀的 Base URL + 申请密钥的地址。
 * 预置只是填表模板，选中后仍可改；不预置密钥，也不替用户猜模型名。
 *
 * 分组：国内官方 / 国际官方 / 聚合网关 / 本地推理 / 自建网关
 */

const P = {
  openai: 'openai-completions',
  responses: 'openai-responses',
  anthropic: 'anthropic-messages',
  ollama: 'ollama',
};

const PRESETS = [
  /* ---------------------------- 国内官方 ---------------------------- */
  { id: 'dashscope', name: '阿里云百炼 / 通义千问', group: '国内官方', protocol: P.openai, baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1', keyUrl: 'https://bailian.console.aliyun.com/?apiKey=1', env: 'DASHSCOPE_API_KEY', models: ['qwen-plus', 'qwen-max', 'qwen-turbo', 'qwen-long'] },
  { id: 'deepseek', name: 'DeepSeek 深度求索', group: '国内官方', protocol: P.openai, baseUrl: 'https://api.deepseek.com/v1', keyUrl: 'https://platform.deepseek.com/api_keys', env: 'DEEPSEEK_API_KEY', models: ['deepseek-chat', 'deepseek-reasoner'] },
  { id: 'moonshot', name: 'Moonshot / Kimi', group: '国内官方', protocol: P.openai, baseUrl: 'https://api.moonshot.cn/v1', keyUrl: 'https://platform.moonshot.cn/console/api-keys', env: 'MOONSHOT_API_KEY', models: ['moonshot-v1-8k', 'moonshot-v1-32k', 'moonshot-v1-128k'] },
  { id: 'zhipu', name: '智谱 GLM', group: '国内官方', protocol: P.openai, baseUrl: 'https://open.bigmodel.cn/api/paas/v4', keyUrl: 'https://open.bigmodel.cn/usercenter/apikeys', env: 'ZHIPU_API_KEY', models: ['glm-4-plus', 'glm-4-air', 'glm-4-flash'] },
  { id: 'volcengine', name: '火山方舟 / 豆包', group: '国内官方', protocol: P.openai, baseUrl: 'https://ark.cn-beijing.volces.com/api/v3', keyUrl: 'https://console.volcengine.com/ark', env: 'ARK_API_KEY', models: [], note: '模型填接入点 ID（ep-…）' },
  { id: 'qianfan', name: '百度千帆 / 文心', group: '国内官方', protocol: P.openai, baseUrl: 'https://qianfan.baidubce.com/v2', keyUrl: 'https://console.bce.baidu.com/qianfan/ais/console/applicationConsole/application', env: 'QIANFAN_API_KEY', models: ['ernie-4.0-8k', 'ernie-3.5-8k'] },
  { id: 'hunyuan', name: '腾讯混元', group: '国内官方', protocol: P.openai, baseUrl: 'https://api.hunyuan.cloud.tencent.com/v1', keyUrl: 'https://console.cloud.tencent.com/hunyuan', env: 'HUNYUAN_API_KEY', models: ['hunyuan-turbo', 'hunyuan-pro'] },
  { id: 'spark', name: '讯飞星火', group: '国内官方', protocol: P.openai, baseUrl: 'https://spark-api-open.xf-yun.com/v1', keyUrl: 'https://console.xfyun.cn/services', env: 'SPARK_API_KEY', models: ['generalv3.5', '4.0Ultra'] },
  { id: 'minimax', name: 'MiniMax', group: '国内官方', protocol: P.openai, baseUrl: 'https://api.minimaxi.com/v1', keyUrl: 'https://platform.minimaxi.com/user-center/basic-information/interface-key', env: 'MINIMAX_API_KEY', models: ['abab6.5s-chat'] },
  { id: 'stepfun', name: '阶跃星辰 StepFun', group: '国内官方', protocol: P.openai, baseUrl: 'https://api.stepfun.com/v1', keyUrl: 'https://platform.stepfun.com/interface-key', env: 'STEPFUN_API_KEY', models: ['step-1-8k', 'step-2-16k'] },
  { id: 'yi', name: '零一万物 Yi', group: '国内官方', protocol: P.openai, baseUrl: 'https://api.lingyiwanwu.com/v1', keyUrl: 'https://platform.lingyiwanwu.com/apikeys', env: 'YI_API_KEY', models: ['yi-large', 'yi-medium'] },
  { id: 'baichuan', name: '百川智能', group: '国内官方', protocol: P.openai, baseUrl: 'https://api.baichuan-ai.com/v1', keyUrl: 'https://platform.baichuan-ai.com/console/apikey', env: 'BAICHUAN_API_KEY', models: ['Baichuan4'] },
  { id: 'sensetime', name: '商汤日日新', group: '国内官方', protocol: P.openai, baseUrl: 'https://api.sensenova.cn/compatible-mode/v2', keyUrl: 'https://console.sensecore.cn', env: 'SENSENOVA_API_KEY', models: ['SenseChat-5'] },
  { id: 'modelscope', name: '魔搭 ModelScope', group: '国内官方', protocol: P.openai, baseUrl: 'https://api-inference.modelscope.cn/v1', keyUrl: 'https://modelscope.cn/my/myaccesstoken', env: 'MODELSCOPE_API_KEY', models: [] },
  { id: 'siliconflow', name: '硅基流动 SiliconFlow', group: '国内官方', protocol: P.openai, baseUrl: 'https://api.siliconflow.cn/v1', keyUrl: 'https://cloud.siliconflow.cn/account/ak', env: 'SILICONFLOW_API_KEY', models: ['deepseek-ai/DeepSeek-V3', 'Qwen/Qwen2.5-72B-Instruct'] },
  { id: 'ppio', name: 'PPIO 派欧云', group: '国内官方', protocol: P.openai, baseUrl: 'https://api.ppinfra.com/v3/openai', keyUrl: 'https://ppinfra.com/user/register', env: 'PPIO_API_KEY', models: [] },
  { id: 'infini', name: '无问芯穹', group: '国内官方', protocol: P.openai, baseUrl: 'https://cloud.infini-ai.com/maas/v1', keyUrl: 'https://cloud.infini-ai.com', env: 'INFINI_API_KEY', models: [] },

  /* ---------------------------- 国际官方 ---------------------------- */
  { id: 'openai', name: 'OpenAI', group: '国际官方', protocol: P.openai, baseUrl: 'https://api.openai.com/v1', keyUrl: 'https://platform.openai.com/api-keys', env: 'OPENAI_API_KEY', models: ['gpt-4o', 'gpt-4o-mini', 'o3-mini'] },
  { id: 'openai-responses', name: 'OpenAI（Responses 协议）', group: '国际官方', protocol: P.responses, baseUrl: 'https://api.openai.com/v1', keyUrl: 'https://platform.openai.com/api-keys', env: 'OPENAI_API_KEY', models: ['gpt-4o', 'o3-mini'] },
  { id: 'anthropic', name: 'Anthropic Claude', group: '国际官方', protocol: P.anthropic, baseUrl: 'https://api.anthropic.com/v1', keyUrl: 'https://console.anthropic.com/settings/keys', env: 'ANTHROPIC_API_KEY', models: ['claude-sonnet-4-5', 'claude-opus-4-1'] },
  { id: 'gemini', name: 'Google Gemini', group: '国际官方', protocol: P.openai, baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai', keyUrl: 'https://aistudio.google.com/apikey', env: 'GEMINI_API_KEY', models: ['gemini-2.5-pro', 'gemini-2.5-flash'], note: '走 Google 的 OpenAI 兼容端点' },
  { id: 'azure', name: 'Azure OpenAI', group: '国际官方', protocol: P.openai, baseUrl: 'https://<资源名>.openai.azure.com/openai/v1', keyUrl: 'https://portal.azure.com', env: 'AZURE_OPENAI_API_KEY', models: [], note: '把 <资源名> 换成你的资源；模型填部署名' },
  { id: 'bedrock', name: 'AWS Bedrock（网关）', group: '国际官方', protocol: P.openai, baseUrl: 'https://bedrock-runtime.<region>.amazonaws.com/v1', keyUrl: 'https://console.aws.amazon.com/bedrock', env: 'AWS_BEARER_TOKEN_BEDROCK', models: [], note: '需区域与 Bearer Token，或前置 LiteLLM' },
  { id: 'mistral', name: 'Mistral AI', group: '国际官方', protocol: P.openai, baseUrl: 'https://api.mistral.ai/v1', keyUrl: 'https://console.mistral.ai/api-keys', env: 'MISTRAL_API_KEY', models: ['mistral-large-latest', 'mistral-small-latest'] },
  { id: 'cohere', name: 'Cohere', group: '国际官方', protocol: P.openai, baseUrl: 'https://api.cohere.ai/compatibility/v1', keyUrl: 'https://dashboard.cohere.com/api-keys', env: 'COHERE_API_KEY', models: ['command-r-plus'] },
  { id: 'xai', name: 'xAI Grok', group: '国际官方', protocol: P.openai, baseUrl: 'https://api.x.ai/v1', keyUrl: 'https://console.x.ai', env: 'XAI_API_KEY', models: ['grok-4', 'grok-3-mini'] },
  { id: 'perplexity', name: 'Perplexity', group: '国际官方', protocol: P.openai, baseUrl: 'https://api.perplexity.ai', keyUrl: 'https://www.perplexity.ai/settings/api', env: 'PERPLEXITY_API_KEY', models: ['sonar', 'sonar-pro'] },
  { id: 'groq', name: 'Groq', group: '国际官方', protocol: P.openai, baseUrl: 'https://api.groq.com/openai/v1', keyUrl: 'https://console.groq.com/keys', env: 'GROQ_API_KEY', models: ['llama-3.3-70b-versatile'] },
  { id: 'cerebras', name: 'Cerebras', group: '国际官方', protocol: P.openai, baseUrl: 'https://api.cerebras.ai/v1', keyUrl: 'https://cloud.cerebras.ai', env: 'CEREBRAS_API_KEY', models: ['llama-3.3-70b'] },
  { id: 'nvidia', name: 'NVIDIA NIM', group: '国际官方', protocol: P.openai, baseUrl: 'https://integrate.api.nvidia.com/v1', keyUrl: 'https://build.nvidia.com', env: 'NVIDIA_API_KEY', models: [] },
  { id: 'github-models', name: 'GitHub Models', group: '国际官方', protocol: P.openai, baseUrl: 'https://models.github.ai/inference', keyUrl: 'https://github.com/settings/tokens', env: 'GITHUB_TOKEN', models: ['openai/gpt-4o'] },
  { id: 'cloudflare', name: 'Cloudflare Workers AI', group: '国际官方', protocol: P.openai, baseUrl: 'https://api.cloudflare.com/client/v4/accounts/<account_id>/ai/v1', keyUrl: 'https://dash.cloudflare.com/profile/api-tokens', env: 'CLOUDFLARE_API_TOKEN', models: [], note: '替换 <account_id>' },

  /* ---------------------------- 聚合网关 ---------------------------- */
  { id: 'openrouter', name: 'OpenRouter', group: '聚合网关', protocol: P.openai, baseUrl: 'https://openrouter.ai/api/v1', keyUrl: 'https://openrouter.ai/keys', env: 'OPENROUTER_API_KEY', models: ['anthropic/claude-sonnet-4.5', 'openai/gpt-4o'] },
  { id: 'together', name: 'Together AI', group: '聚合网关', protocol: P.openai, baseUrl: 'https://api.together.xyz/v1', keyUrl: 'https://api.together.xyz/settings/api-keys', env: 'TOGETHER_API_KEY', models: [] },
  { id: 'fireworks', name: 'Fireworks AI', group: '聚合网关', protocol: P.openai, baseUrl: 'https://api.fireworks.ai/inference/v1', keyUrl: 'https://fireworks.ai/account/api-keys', env: 'FIREWORKS_API_KEY', models: [] },
  { id: 'deepinfra', name: 'DeepInfra', group: '聚合网关', protocol: P.openai, baseUrl: 'https://api.deepinfra.com/v1/openai', keyUrl: 'https://deepinfra.com/dash/api_keys', env: 'DEEPINFRA_API_KEY', models: [] },
  { id: 'novita', name: 'Novita AI', group: '聚合网关', protocol: P.openai, baseUrl: 'https://api.novita.ai/v3/openai', keyUrl: 'https://novita.ai/settings/key-management', env: 'NOVITA_API_KEY', models: [] },
  { id: 'replicate', name: 'Replicate', group: '聚合网关', protocol: P.openai, baseUrl: 'https://openai-compatible.replicate.com/v1', keyUrl: 'https://replicate.com/account/api-tokens', env: 'REPLICATE_API_TOKEN', models: [] },
  { id: 'huggingface', name: 'Hugging Face Router', group: '聚合网关', protocol: P.openai, baseUrl: 'https://router.huggingface.co/v1', keyUrl: 'https://huggingface.co/settings/tokens', env: 'HF_TOKEN', models: [] },
  { id: 'vercel-ai', name: 'Vercel AI Gateway', group: '聚合网关', protocol: P.openai, baseUrl: 'https://ai-gateway.vercel.sh/v1', keyUrl: 'https://vercel.com/dashboard', env: 'AI_GATEWAY_API_KEY', models: [] },

  /* ---------------------------- 本地推理 ---------------------------- */
  { id: 'ollama', name: 'Ollama', group: '本地推理', protocol: P.ollama, baseUrl: 'http://127.0.0.1:11434', keyUrl: '', env: '', models: [], note: '本机原生协议，无需密钥' },
  { id: 'ollama-openai', name: 'Ollama（OpenAI 兼容）', group: '本地推理', protocol: P.openai, baseUrl: 'http://127.0.0.1:11434/v1', keyUrl: '', env: '', models: [] },
  { id: 'lmstudio', name: 'LM Studio', group: '本地推理', protocol: P.openai, baseUrl: 'http://127.0.0.1:1234/v1', keyUrl: '', env: '', models: [] },
  { id: 'llamacpp', name: 'llama.cpp server', group: '本地推理', protocol: P.openai, baseUrl: 'http://127.0.0.1:8080/v1', keyUrl: '', env: '', models: [] },
  { id: 'vllm', name: 'vLLM', group: '本地推理', protocol: P.openai, baseUrl: 'http://127.0.0.1:8000/v1', keyUrl: '', env: '', models: [] },
  { id: 'xinference', name: 'Xinference', group: '本地推理', protocol: P.openai, baseUrl: 'http://127.0.0.1:9997/v1', keyUrl: '', env: '', models: [] },
  { id: 'localai', name: 'LocalAI', group: '本地推理', protocol: P.openai, baseUrl: 'http://127.0.0.1:8080/v1', keyUrl: '', env: '', models: [] },

  /* ---------------------------- 自建网关 ---------------------------- */
  { id: 'oneapi', name: 'One API / New API', group: '自建网关', protocol: P.openai, baseUrl: 'http://127.0.0.1:3000/v1', keyUrl: '', env: '', models: [], note: '自建的 OpenAI 兼容聚合面板' },
  { id: 'litellm', name: 'LiteLLM Proxy', group: '自建网关', protocol: P.openai, baseUrl: 'http://127.0.0.1:4000/v1', keyUrl: '', env: '', models: [] },
  { id: 'magpie', name: 'magpie 本机网关', group: '自建网关', protocol: P.anthropic, baseUrl: 'http://127.0.0.1:3425/v1', keyUrl: '', env: '', models: [], note: 'Anthropic Messages 协议' },
  { id: 'custom', name: '自定义（手填）', group: '自建网关', protocol: P.openai, baseUrl: '', keyUrl: '', env: '', models: [], note: '任何 OpenAI 兼容端点' },
];

const GROUPS = [...new Set(PRESETS.map(p => p.group))];

function publicView() {
  return { groups: GROUPS, presets: PRESETS };
}

module.exports = { PRESETS, GROUPS, publicView };