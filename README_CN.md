# StoryGen Atelier
[English](README_en.md) | [中文](README_CN.md)

AI 辅助的分镜与视频工作台。可以从一句话生成镜头，也可以用内置示例或自己的图片试剪，按镜修改后合成 MP4。

![All Styles](exampleImg/all.png)

## 从分镜到成片

1. **建立分镜**。未配置文本服务时，首页提供「手写分镜」和「示例项目」。选择《灯塔来信》可直接预演 4 镜、20 秒的故事，《山海之间》支持将 4 张照片循环编排为 2–12 镜。两种示例都能在本地合成。配置模型后，剧本输出会校验镜头数量、顺序、重复内容、动作、剪辑方式和时长。校验失败会尝试一次修正。
2. **选择参考图**。上传角色、场景或道具图，也可从当前分镜和已保存项目中选择素材。Gemini、Grok 和 MiniMax H3-Image 在本应用中每镜最多四张，image-01 支持一张角色图。没有手工指定时，Gemini 和 MiniMax 默认参考成功生成的第一镜。各镜可编辑画面提示、重绘、替换、切回上一版图片和锁定。锁定保护画面与参数，关联镜头变化仍可能影响过渡片段。
3. **决定剪辑方式**。首尾帧连接相邻图片，独立镜头只使用当前图，本地定格用 FFmpeg 生成静止画面。MiniMax H3 的参考生成模式使用当前图与所选参考图，和首尾帧互斥。最后一镜不使用首尾帧。静帧预演不调用模型。
4. **按需生成**。界面显示已复用、本地处理和新生成秒数。价格仅按 [MiniMax 国际站](https://platform.minimax.io/docs/pricing/overview) 2026-12-16 的部分型号输出单价估算。可以只生成一段，也可直接合成。首次提交前会保存到项目库。缺图时先修复，已完成的片段会复用。服务重启后从项目库载入，重新点击生成会先使用已记录的任务 ID。清空日志不会清除缓存。“换一版”会使该片段在下次生成时重新计费。
5. **审片与交付**。配置 Gemini 后，可手动把单段压缩视频及参考帧、运镜说明发送到 Gemini 审片，可能产生费用。结果可按秒定位，不会触发自动重生成。导出成片后，可分别上传旁白和音乐（MP3/WAV，每轨 32 MiB 以内），设定音量并另存混音版本。音轨从片头开始。导出 v2 工程会将当前分镜图片、参考图和台词打包成 JSON（上限 128 MiB）。新机器可直接导入。备选图、音频、视频及任务记录仍需另存。图片与音频保存在本机，删除项目库条目不会删除共享素材。

## 编辑已保存的项目

从首页点「继续编辑」，或在「项目库」按名称搜索。点击项目名可以修改名称和画面风格。手机首页顶部也有最近项目入口。

- **分镜**。在镜头序列上用方向键切换，按 Home 或 End 跳到首尾。拖动进度条可以定位，点击画面可放大。用「网格视图」浏览全部镜头。
- **配音与成片**。在「配音」点一行台词可直接编辑。切回分镜再返回，当前选择的音色仍会保留。生成配音后，可随画面一起预演。到「成片」查看历史版本。
- **保存**。按 Ctrl+S 或 ⌘S 保存整个项目。新项目首次保存后，修改镜头时会同步到项目库。若保存失败，当前页面保留改动，恢复连接后可再次保存。退出未保存的项目时，可以选择保存并返回、取消或放弃改动。

## 先定故事和台词

- **零密钥**。选择「手写分镜」，按每行一镜输入 2–12 行，镜头数由非空行自动识别，可另选目标总时长。点击「创建分镜」后逐镜上传图片，默认本地定格。也可直接导入 v2 工程。修改配音台词不会重新渲染视频。
- **AI 导演**。在 `backend/.env` 设置 `LLM_PROVIDER=ollama`，启动本地 Ollama 并运行 `ollama pull qwen3:4b-instruct`。可用 `OLLAMA_URL` 和 `OLLAMA_MODEL` 覆盖。其他选择为 Gemini 和 MiniMax。纯文本模型只收素材名称和特征。使用纯文本模型时请保留运镜描述，清空后自动分析首尾帧需要视觉模型。参阅 [Ollama 结构化输出](https://docs.ollama.com/capabilities/structured-outputs)。
- **逐镜审稿**。AI 默认先出草稿。写一句话让模型扩展，或将行数对齐镜头数以保留事件顺序。下面的三行示范了指定台词的写法。一般短句以句号分隔且数量恰好等于镜头数时也会逐句保留。为角色上传定妆图并设置不同名字和固定特征，检查各镜的出镜名单，再点击「生成缺图」。模型服务可能计费。
- **时长与剪辑**。每镜 4、6 或 8 秒。总时长按 2 秒步进分配。换场、人物进出、大幅改变景别时，导演会将不适合的首尾帧连接改为独立镜头。可以逐镜修改。实际模型若会调整时长，以页面的合成计划为准。

```text
两人在灯塔收到来信。｜旁白｜这封信没有地址。
小橙把信递给小蓝。｜小橙｜你来拆吧！
只有小蓝出镜，展开信纸。｜小蓝｜是一颗星星！
```

## 自动配音和字幕

macOS 默认调用本机 `say`，需安装对应的普通话音色。其他系统默认关闭。可显式设置 `TTS_PROVIDER=minimax`、`MINIMAX_API_KEY` 与 `MINIMAX_SPEECH_MODEL`，此时点击付费配音按钮才会发送台词。设置 `TTS_PROVIDER=off` 可关闭。详见 [MiniMax 同步语音接口](https://platform.minimax.io/docs/api-reference/speech-t2a-http)。

为每个发声角色选音色，点「生成配音与字幕」试听并导出 WAV 和 SRT。台词过长会提示修改镜头。静音镜头可用 `画面｜无台词｜`。合成成片后，在播放窗口勾选自动配音，按需追加音乐并点「另存混音版本」。混音版含可选的中文软字幕轨。编辑台词或时长后重新配音。不要在不同用户之间共享本地数据目录。

## 本地 ComfyUI 生图（可选）

设置 `IMAGE_PROVIDER=comfyui`、`COMFYUI_URL=http://127.0.0.1:8188` 和 `COMFYUI_WORKFLOW`（服务端可信的 API 格式 JSON 文件绝对路径）。在正向提示词内加入 `{{prompt}}`，可将种子值替换为字符串 `"{{seed}}"`。使用参考图时可另设 `COMFYUI_REFERENCE_WORKFLOW`，将 Load Image 节点的图片字段依次填为 `"{{image1}}"` 至 `"{{image4}}"`，槽位数要和本次选择的图片数一致。使用 Save Image 节点，读取第一个保存结果。工作流所需模型与节点由本地 ComfyUI 提供。[本地服务接口](https://docs.comfy.org/development/comfyui-server/comms_routes)

## 升级与验证

- 默认需要 Node.js 22+。已有安装请在两端重新安装依赖并重启。Vertex 提交和查询统一使用 `VERTEX_VEO_MODEL`，兼容旧的 `VERTEX_VEO_MODEL_ID`。旧的 Gemini 3 Pro 预览文本、图片、2.5 Flash 与 Veo 3.1 预览名称会在运行时映射，不改写现有 .env。页面展示实际模型。参考 [Gemini 停用表](https://ai.google.dev/gemini-api/docs/deprecations) 和 [Vertex 变更](https://docs.cloud.google.com/vertex-ai/generative-ai/docs/release-notes)。
- `VIDEO_CONCURRENCY` 默认 2，范围 1–6。单进程内合并重复提交。只要已保存任务 ID，轮询或下载中断后即可重查。若供应商接单后连接在收到 ID 前断开，请先核对供应商后台。没有保证跨进程只扣一次费用。
- 默认使用 `backend/data`，可设置 `STORYGEN_DATA_DIR`。素材以内容哈希命名。自定义前端连接地址时同步设置 `VITE_API_BASE_URL`（含 /api）及 `PUBLIC_API_ORIGIN`（不含 /api）。默认仅监听 127.0.0.1。需要其他地址时设置 `HOST` 和 `FRONTEND_ORIGIN`（完整的前端来源，含端口，不含路径）。无账号隔离，请勿直接公开服务。
- 在 backend 执行 `npm test`，在 frontend 执行 `npm run lint` 和 `npm run build`。测试使用临时数据库、模拟模型和本地 FFmpeg，不需要模型密钥。另有可选的 `npm run eval:director`，调用本机 Ollama 对 12 个脚本检查事件顺序、时长、出镜名单和切镜，输出 `backend/data/director-eval.json`。只测文本规划，不评价图片和视频质量。

### 浏览器回归

前后端依赖安装完成后，在 `e2e` 目录执行 `npm ci`。使用已有 Chromium 时将 `CHROMIUM_PATH` 设为浏览器可执行文件路径，否则可执行 `npx playwright install chromium`。运行 `npm test` 验证手写脚本、缺图保护、上传、合成、导出再导入、片段复用、键盘操作、触屏布局、保存重试和模拟 AI 草稿。设置 `TEST_OLLAMA=1` 后另跑一次真实模型的双人转单人分镜。测试用独立端口 15305 和 15818，数据在 `e2e/.data`，不加载项目的后端 `.env`。可通过环境变量传入 `OLLAMA_URL` 与 `OLLAMA_MODEL`。

## 技术栈
- **前端**: React, Vite, Mantine UI (组件库)
- **后端**: Node.js (Express), better-sqlite3 (高性能数据存储), FFmpeg (视频拼接)
- **AI 服务** 支持 Gemini、Vertex AI Veo、MiniMax、Grok、Ollama 和 ComfyUI

## 目录结构
```
backend/    Node.js + Express API，调用 Gemini/Vertex，管理日志与数据
frontend/   React + Vite + Mantine UI
guide/      提示词指南
exampleImg/ README 用的示例分镜帧图（从本地数据导出）
backend.log / frontend.log 运行期日志
```

## 运行要求
- Node.js 22+，npm
- ffmpeg
- **Google Cloud 项目**：使用 Veo 时启用 **Vertex AI API**（Veo 模型用于视频生成）
- **Gemini API Key（可选）**：选择 Gemini 时用于分镜、图像生成或审片
- **MiniMax API Key（可选）**：配置后文本 / 帧图 / 片段可改走 MiniMax-M3.1-Flash / image-01 / MiniMax-H3

## 环境变量
在 `backend/.env`（可复制 `.env.example`）配置：
```
PORT=3005
GEMINI_API_KEY=your_gemini_api_key_here
GEMINI_TEXT_MODEL=gemini-3.8-flash
GEMINI_TRANSITION_MODEL=gemini-3.5-flash-lite
GEMINI_IMAGE_MODEL=gemini-3-pro-image
GEMINI_REVIEW_MODEL=gemini-3.8-flash
# Vertex AI (仅 Veo 需要)
VERTEX_PROJECT_ID=
VERTEX_LOCATION=us-central1
VERTEX_VEO_MODEL=veo-3.1-generate-001

# MiniMax（可选：文本 / 图像 / 视频）
MINIMAX_API_KEY=
MINIMAX_API_REGION=global_en   # global_en -> api.minimax.io，cn_zh -> api.minimaxi.com
LLM_PROVIDER=                  # 设为 "minimax" 时，分镜与转场文本走 MiniMax
MINIMAX_TEXT_MODEL=MiniMax-M3.1-Flash
MINIMAX_TEXT_THINKING=
MINIMAX_TEXT_REASONING_EFFORT=max
IMAGE_PROVIDER=                # 设为 "minimax" 时，分镜帧图走 image-01
MINIMAX_IMAGE_MODEL=image-01
VIDEO_PROVIDER=                # 设为 "minimax" 时，视频片段走 MiniMax-H3（替代 Vertex Veo）
MINIMAX_VIDEO_MODEL=MiniMax-H3
MINIMAX_VIDEO_RESOLUTION=2K
```

设置 `LLM_PROVIDER=minimax` 后，未指定文本模型时使用 `MiniMax-M3.1-Flash`。已有的显式模型选择保持不变。Flash 始终开启自适应思考，`MINIMAX_TEXT_REASONING_EFFORT` 支持 low、medium、high、xhigh 和 max（默认）。M3 仍可用 `MINIMAX_TEXT_THINKING=disabled` 关闭思考，M4 会忽略这个旧值。详见 [MiniMax 文本模型](https://platform.minimax.io/docs/guides/text-generation)。

配置 `MINIMAX_API_KEY` 后，未显式设置的图片和视频服务会自动选择 MiniMax。其余设置见 `backend/.env.example`。

## 可选的 Grok API

在 `backend/.env` 设置 `XAI_API_KEY`，只把需要的阶段设为 `grok`，然后重启后端。仅填写密钥不会自动切换。启用的阶段会把相应的文本或图像发送到 xAI，可能产生费用。请先审阅草稿，再提交生成。

| 配置 | 用途 | 默认模型 |
| --- | --- | --- |
| `LLM_PROVIDER=grok` | [结构化分镜与转场分析](https://docs.x.ai/developers/model-capabilities/text/structured-outputs) | `grok-4.7` |
| `IMAGE_PROVIDER=grok` | [生图与参考图编辑](https://docs.x.ai/developers/model-capabilities/images/multi-image-editing)，每镜最多四张参考图 | `grok-imagine-image-2.0` |
| `VIDEO_PROVIDER=grok` | [独立镜头与首尾帧视频](https://docs.x.ai/developers/model-capabilities/video/generation) | `grok-imagine-video-1.5` |

首尾帧使用 720p 或 480p。可在 `backend/.env.example` 查看模型、分辨率和生成音频的开关。中断后再次生成同一段，会先查询已保存的任务号。如果首次提交时未能收到任务号，请先检查服务商控制台。此集成只调用 API，不启动 Grok Build CLI，也不读取 CLI 登录凭据。

## 可选的 ImagineArt API

在 `backend/.env` 设置 `IMAGINE_API_KEY`，只把需要的阶段设为 `imagineart`，然后重启后端。仅填写密钥不会自动切换。启用的阶段会把提示词和图片发送到 ImagineArt，可能产生费用。请先审阅草稿，再提交生成。

| 配置 | 用途 | 默认模型 |
| --- | --- | --- |
| `IMAGE_PROVIDER=imagineart` | [分镜帧图](https://platform.imagine.art/docs)，有参考图时（每镜最多三张）改用编辑模型 | `imagineart-2.0` / `imagineart-2.0-edit` |
| `VIDEO_PROVIDER=imagineart` | 独立镜头与首尾帧视频 | `seedance-2.5-frames` |

ImagineArt 的 URL 输入必须是公开地址，所以本地帧图和参考图会先作为素材上传到 ImagineArt。模型和分辨率选项见 `backend/.env.example`。中断后再次生成同一段，会先查询已保存的任务号。如果首次提交时未能收到任务号，请先检查服务商控制台。

## 快速启动 (推荐)
无需分别启动前后端，直接在根目录运行：
```bash
# 赋予执行权限（仅需一次）
chmod +x start_servers.sh
# 启动服务
./start_servers.sh
```
macOS 也可以直接双击 **`start_macos.command`**（首次可能需要 `chmod +x`）。脚本会：
1. 检查 Node.js 22+ / npm（缺 ffmpeg 时给出提醒）
2. 首次运行时自动安装前后端依赖
3. 在端口 **3005** 启动后端 API、**5180** 启动前端界面
4. 等两个端口都能响应后才提示访问地址；日志分别写入 `backend.log` / `frontend.log`

启动失败时会打印错误原因和对应日志的末尾几行，并保持窗口不关闭——旧版脚本把服务丢到后台就退出，依赖没装好时只会看到窗口闪退，真实报错（如 `Cannot find module 'express'`）藏在日志里。

## 手动安装与启动
后端：
```bash
cd backend
npm install
cp .env.example .env  # 并填入真实 key
npm run dev           # 或 npm start
```
前端（默认 5180 端口）：
```bash
cd frontend
npm install
npm run dev
```
打包：
```bash
cd frontend && npm run build
```

## 示例
- 分镜风格示例：
  - 动漫风格示例：![Anime](exampleImg/Anime.png)

https://github.com/user-attachments/assets/a70279b0-80f7-4b9a-96fb-173e5912d43a

 - <img width="1198" height="1242" alt="image" src="https://github.com/user-attachments/assets/f78a1b54-2490-4d51-80c9-6bb8d41b0b49" />

https://github.com/user-attachments/assets/66bbe81e-34f1-44dd-b648-2a8cb84e5eba
  
  - 赛博朋克示例：![Cyberpunk](exampleImg/Cyberpunk.png)
  - 
https://github.com/user-attachments/assets/ad56e3c8-c14e-48fb-8366-ad22c4e8ea60

  - 吉卜力风示例：![Ghibli Style](exampleImg/GhibliStyle.png)
  - 
https://github.com/user-attachments/assets/fe6c57fa-0bb5-4c81-8efb-1c7c52011948

  - 写实示例：![Realism](exampleImg/Realism.png)
  - 
https://github.com/user-attachments/assets/2ca41cbf-2765-4e6b-8e85-8ba0e8e191f5

  - 国风水墨示例：![Chinese Ink](exampleImg/ChineseInk.png)
  - 
https://github.com/user-attachments/assets/99305353-a348-45ca-add7-f9692bccdc95
