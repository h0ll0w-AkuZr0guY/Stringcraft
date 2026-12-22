# 分解前奏实验

独立的本地实验入口。限 4/4、能从分轨得到脉冲的连续分解音型，最长八小节。输出一个独立的日常指弹草稿。没有改动桌面或 Pages 的默认编配，没有训练模型，也不使用曲名、歌词或网上曲谱作为输入。

## 本地复现

在仓库根目录使用已有本地分离运行环境和 FFmpeg、Node、开发依赖。已有模型、权重路径和离线设置沿用本地分析环境。输出目录必须是源码外的新目录，在统一工作区内使用私有维护目录。

```powershell
python scripts/recover-opening.py --audio $source ../.maintenance/intro-run
python scripts/recover-opening.py --reuse ../.maintenance/intro-run ../.maintenance/intro-check
```

首次分析录音前 46 秒，保留 raw.json、分轨和模型信息。再次分析只读上述目录的 raw.json、original.wav、vocals.wav、drums.wav。成功时产生 attacks.json 与可导入工作台的 project.json。退出码 2 表示证据不足，保留原分析，无替代乐句。只调整吉他映射时可执行 `node scripts/picked-opening.mjs attacks.json project.json`，需指定私有目录内的实际路径。项目只含分解乐句，原始识别保留在实验目录，不能覆盖人工编辑项目。

## 信号与决策

1. [Basic Pitch](https://github.com/spotify/basic-pitch) 提供伴奏复音候选。沿用 HTDemucs 分轨与现有节拍网格，用较强起音估计八分音符相位。检查每小节前两拍的鼓和人声比例，允许后半小节开始进入其他声部，因此收尾处仍可能受鼓干扰。
2. 参考 [Onsets and Frames](https://magenta.tensorflow.org/onsets-frames) 对起音与持续的区分，以及 [librosa 的频谱增量](https://librosa.org/doc/0.11.0/generated/librosa.onset.onset_strength.html)，这里自算候选基频及前三个泛音在起音前后 130 ms 窗内的正增量。当前仅用这些证据重排候选，没有引入额外模型权重。
3. 受[重复结构分析](https://librosa.org/doc/main/generated/librosa.segment.recurrence_matrix.html)启发，相同小节位置跨小节投票，仅支持本处已有的候选。发生疑似拆分的晚起音时，只有相邻早一格有实测同音、强度为正且其他小节支持时才提前。不插补缺音。
4. 参考 [guitar-tab-generator](https://github.com/noahbaculi/guitar-tab-generator) 的弦品选择思路。吉他插件保留代价最低的 16 条部分路径，约束品位、重复拨弦、换把与延音。优先固定低把位手型，再用既有按弦校验。击弦和时值是编配建议。

## 评估边界

对齐同段原录音、旧版音频和公开谱例，分别检查起音、低音走向、重复段变奏、手型和收尾节奏。公开编配可以有意简化，匹配少数片段不能代替准确率。现有三条私人录音仅一条进入该分支，另两条不生成实验乐句。缺少同时拨弦、节拍变化和唱段的验证，不能外推到完整曲目、其他难度或任意乐器。原音频与第三方曲谱不进仓库。
