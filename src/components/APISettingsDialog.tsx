import { useEffect, useRef } from "react";
import { LockKeyhole, X } from "lucide-react";
import { useWorkbenchContext } from "../hooks/WorkbenchContext";
import { nativeHost, pagesEdition } from "../edition";
import { setPreference, textLabels, type TextSize } from "../preferences";

export default function APISettingsDialog({
  size,
  setSize,
}: {
  size: TextSize;
  setSize: (size: TextSize) => void;
}) {
  const c = useWorkbenchContext();
  const host = nativeHost();
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    dialog.current?.showModal();
  }, []);
  const close = () => {
    setPreference("provider", {
      endpoint: c.ai.endpoint.trim(),
      model: c.ai.model.trim(),
    });
    c.setSettings(false);
  };
  return (
    <dialog
      ref={dialog}
      className="global-settings"
      aria-labelledby="settings-title"
      onCancel={(event) => {
        event.preventDefault();
        close();
      }}
    >
      <header className="settings-header">
        <h2 id="settings-title">全局设置</h2>
        <button className="icon-button" aria-label="关闭设置" onClick={close}>
          <X size={20} />
        </button>
      </header>
      <section>
        <h3>显示</h3>
        <label>
          界面文字
          <select
            value={size}
            onChange={(e) => setSize(e.target.value as TextSize)}
          >
            {Object.entries(textLabels).map(([id, label]) => (
              <option key={id} value={id}>
                {label}
              </option>
            ))}
          </select>
        </label>
      </section>
      {
        <section>
          <h3>云端编配助手</h3>
          {pagesEdition && (
            <p>
              网页使用浏览器转录，云端请求由浏览器直连。服务商需允许跨域访问。请仅在可信设备上输入自己的临时密钥。
            </p>
          )}
          <label className="inline-check">
            <input
              type="checkbox"
              checked={c.useAI}
              onChange={(e) => c.setUseAI(e.target.checked)}
            />
            自动选择变调夹
          </label>
          <div className="settings-fields">
            <label>
              API 地址
              <input
                value={c.ai.endpoint}
                onChange={(e) =>
                  c.setAI({
                    ...c.ai,
                    endpoint: e.target.value,
                    audioReview: false,
                  })
                }
              />
            </label>
            <label>
              模型名称
              <input
                value={c.ai.model}
                onChange={(e) => c.setAI({ ...c.ai, model: e.target.value })}
              />
            </label>
          </div>
          <label>
            API Key
            <input
              type="password"
              autoComplete="off"
              value={c.ai.key}
              onChange={(e) => c.setAI({ ...c.ai, key: e.target.value })}
              placeholder="仅保留在本次会话"
            />
          </label>
          <label>
            独奏指弹润色
            <select
              value={c.ai.rounds ?? 2}
              onChange={(e) =>
                c.setAI({
                  ...c.ai,
                  rounds: Number(e.target.value) as 1 | 2,
                  audioReview: false,
                })
              }
            >
              <option value={2}>两轮 · 编配后复核连奏</option>
              <option value={1}>一轮 · 只调整乐段和收尾</option>
            </select>
          </label>
          {c.ai.rounds !== 1 &&
            c.ai.endpoint.trim().replace(/\/$/, "") ===
              "https://dashscope.aliyuncs.com/compatible-mode/v1" && (
              <label className="inline-check">
                <input
                  type="checkbox"
                  checked={!!c.ai.audioReview}
                  onChange={(e) =>
                    c.setAI({ ...c.ai, audioReview: e.target.checked })
                  }
                />
                百炼 Omni 听审 · 第 2 轮额外发送约 6
                秒合成吉他试听，不上传原录音
              </label>
            )}
          <p className="settings-privacy">
            <LockKeyhole size={16} />
            自动选夹只提交候选评分、音符数量和难度。独奏指弹的「AI
            润色」需单独点击，默认只发送速度、调性与收尾候选、空档统计和乐句指标。每次润色最多调用两次，可能产生费用。仅使用可信的
            HTTPS 接口，需兼容 OpenAI Chat Completions。密钥仅本次会话有效。
          </p>
          <button
            className="button secondary small"
            onClick={() => c.setAI({ ...c.ai, key: "" })}
          >
            清除 Key
          </button>
        </section>
      }
      {host && (
        <section>
          <h3>本地模型</h3>
          <p>
            {c.engineState?.message ?? "正在查看模型状态"}。目录变更后重启应用。
          </p>
          <button
            className="button secondary small"
            onClick={() => host.postMessage("choose-models")}
          >
            选择模型目录
          </button>
        </section>
      )}
      <section>
        <h3>关于弦作</h3>
        <p>
          {__APP_VERSION__} · {__BUILD_SHA__}
        </p>
        {host && (
          <div className="settings-actions">
            <button
              className="button secondary small"
              onClick={() => host.postMessage("open-data")}
            >
              打开数据目录
            </button>
            <button
              className="button secondary small"
              onClick={() => host.postMessage("quit")}
            >
              退出弦作
            </button>
          </div>
        )}
      </section>
      <footer>
        <button className="button primary" onClick={close}>
          完成设置
        </button>
      </footer>
    </dialog>
  );
}
