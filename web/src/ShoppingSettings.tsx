import { useState } from "react";
import { Bell, SlidersHorizontal, Plug } from "lucide-react";
import { request } from "./shoppingClient";
import { useShoppingAction } from "./useShoppingAction";

export type ShoppingProfile = {
  budget: number;
  devices: string[];
  brand_preferences: string[];
  sensitivities: string[];
  acceptable_risk: string;
};
export type NotificationPreference = {
  email_enabled: boolean;
  in_app_enabled: boolean;
  quiet_start: string | null;
  quiet_end: string | null;
};
export type UserLLMConfig = {
  configured: boolean;
  enabled: boolean;
  api_key_hint?: string | null;
  base_url: string;
  model: string;
  vision_model: string;
  wire_api: "responses" | "chat_completions" | string;
  last_test_status?: string | null;
  last_test_at?: string | null;
  last_test_error?: string | null;
};

type Props = {
  modelFirst: boolean;
  profile: ShoppingProfile;
  preferences: NotificationPreference;
  config: UserLLMConfig;
  onProfile: (value: ShoppingProfile) => void;
  onPreferences: (value: NotificationPreference) => void;
  onConfig: (value: UserLLMConfig) => void;
};

const sections = [
  { id: "preferences", title: "购物档案", Icon: SlidersHorizontal },
  { id: "alerts", title: "提醒方式", Icon: Bell },
  { id: "model", title: "个人模型", Icon: Plug },
] as const;
const splitList = (value: string) => value.split(/[,，、\n]/).map(item => item.trim()).filter(Boolean);
const put = (body: unknown) => ({ method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });

export function SettingsPanel({ modelFirst, profile, preferences, config, onProfile, onPreferences, onConfig }: Props) {
  const [tab, setTab] = useState<typeof sections[number]["id"]>(() => modelFirst ? "model" : "preferences");
  const [budget, setBudget] = useState(profile.budget);
  const [brands, setBrands] = useState((profile.brand_preferences || []).join("，"));
  const [devices, setDevices] = useState((profile.devices || []).join("，"));
  const [factors, setFactors] = useState((profile.sensitivities || []).join("，"));
  const [risk, setRisk] = useState(profile.acceptable_risk);
  const [alerts, setAlerts] = useState(preferences);
  const [key, setKey] = useState("");
  const [url, setUrl] = useState(config.base_url);
  const [model, setModel] = useState(config.model || "gpt-5.6-sol");
  const [vision, setVision] = useState(config.vision_model || "gpt-5.6-sol");
  const [protocol, setProtocol] = useState(config.wire_api || "responses");
  const [notice, setNotice] = useState("");
  const { run, busy, error, clearError } = useShoppingAction();
  function action(work: () => Promise<void>) { setNotice(""); void run(work); }
  const configPath = "/api/v1/shopping/llm-config";
  async function saveProfile() {
    const next = { ...profile, budget, acceptable_risk: risk, devices: splitList(devices), brand_preferences: splitList(brands), sensitivities: splitList(factors) };
    const saved = await request<{ profile: ShoppingProfile }>("/api/v1/shopping/profile", put(next));
    onProfile(saved.profile);
    setNotice("购物档案已保存。");
  }
  async function saveAlerts() {
    if (Boolean(alerts.quiet_start) !== Boolean(alerts.quiet_end)) throw new Error("请同时填写静默开始和结束时间，或同时留空。");
    onPreferences(await request<NotificationPreference>("/api/v1/shopping/notification-preferences", put(alerts)));
    setNotice("提醒方式已保存。");
  }
  async function saveModel() {
    const next = await request<UserLLMConfig>(configPath, put({ api_key: key.trim() || undefined, model, vision_model: vision, base_url: url, wire_api: protocol, enabled: true }));
    onConfig(next);
    setKey("");
    setNotice("配置已保存，可以测试连接。");
  }
  async function testModel() {
    const result = await request<{status: string; config: UserLLMConfig}>(configPath + "/test", { method: "POST" });
    onConfig(result.config);
    if (result.status !== "ok") throw new Error(result.config.last_test_error || "连接失败，请核对模型和密钥。");
    setNotice("连接测试成功。");
  }
  async function clearModel() {
    await request(configPath, { method: "DELETE" });
    onConfig({ configured: false, enabled: false, base_url: "", model: "", vision_model: "", wire_api: "responses" });
    setKey(""); setUrl(""); setModel("gpt-5.6-sol"); setVision("gpt-5.6-sol"); setProtocol("responses");
    setNotice("个人模型配置已清除。");
  }
  const modelEdited = Boolean(key) || url !== config.base_url || model !== (config.model || "gpt-5.6-sol") || vision !== (config.vision_model || "gpt-5.6-sol") || protocol !== (config.wire_api || "responses");
  const submit = tab === "preferences" ? saveProfile : tab === "alerts" ? saveAlerts : saveModel;
  return <section className="service-page buyer-settings">
    <header className="service-heading"><h1>账号设置</h1></header>
    <div className="buyer-layout">
      <nav className="service-sheet buyer-nav" aria-label="设置分类">{sections.map(({id,title,Icon}) =>
        <button type="button" key={id} aria-pressed={tab === id} disabled={busy} onClick={() => { setTab(id); setNotice(""); clearError(); }}><Icon size={18}/>{title}</button>)}</nav>
      <form className="service-sheet buyer-form" onSubmit={event => { event.preventDefault(); action(submit); }}>
        <h2>{sections.find(item => item.id === tab)?.title}</h2>
        <fieldset disabled={busy}>
        {tab === "preferences" && <>
          <label>常用预算（元）<input type="number" min="0" step="0.01" required value={budget} onChange={e => setBudget(Number(e.target.value))}/></label>
          <label>已有设备<input value={devices} placeholder="手机、平板、耳机" onChange={e => setDevices(e.target.value)}/></label>
          <label>偏好品牌<input value={brands} placeholder="多个品牌用逗号分隔" onChange={e => setBrands(e.target.value)}/></label>
          <label>关注因素<input value={factors} onChange={e => setFactors(e.target.value)}/></label>
          <label>可接受风险<select value={risk} onChange={e => setRisk(e.target.value)}><option value="low">只接受低风险</option><option value="medium">可接受适度风险</option><option value="high">价格优先</option></select></label>
        </>}
        {tab === "alerts" && <>
          <label className="buyer-toggle">站内提醒<input type="checkbox" checked={alerts.in_app_enabled} onChange={e => setAlerts({...alerts, in_app_enabled:e.target.checked})}/></label>
          <label className="buyer-toggle">邮件提醒<input type="checkbox" checked={alerts.email_enabled} onChange={e => setAlerts({...alerts, email_enabled:e.target.checked})}/></label>
          <div className="quiet-grid"><label>静默开始<input type="time" value={alerts.quiet_start || ""} onChange={e => setAlerts({...alerts, quiet_start:e.target.value || null})}/></label>
          <label>静默结束<input type="time" value={alerts.quiet_end || ""} onChange={e => setAlerts({...alerts, quiet_end:e.target.value || null})}/></label></div>
          <small>静默期间继续记录降价，暂停外部通知。</small>
        </>}
        {tab === "model" && <>
          <p>智能对比和在线截图识别使用这个账户的模型额度。</p>
          <label>API Key<input type="password" required={!config.configured} autoComplete="new-password" value={key} placeholder={config.configured ? "已保存，留空沿用当前密钥" : "输入个人 API Key"} onChange={e => setKey(e.target.value)}/></label>
          <label>Base URL<input type="url" value={url} placeholder="https://api.openai.com/v1" onChange={e => setUrl(e.target.value)}/></label>
          <label>文本模型<input required value={model} onChange={e => setModel(e.target.value)}/></label>
          <label>视觉模型<input required value={vision} onChange={e => setVision(e.target.value)}/></label>
          <label>协议<select value={protocol} onChange={e => setProtocol(e.target.value)}><option value="responses">Responses</option><option value="chat_completions">Chat Completions</option></select></label>
          <small>{config.last_test_status === "ok" ? "上次连接测试成功" : config.last_test_status ? "上次连接测试失败" : config.configured ? "已保存，等待测试连接" : "尚未配置"}</small>
        </>}
        <div className="buyer-actions"><button className="service-primary">{busy ? "处理中…" : tab === "model" ? "保存并启用" : "保存设置"}</button>
          {tab === "model" && <><button type="button" className="service-outline" disabled={!config.configured || modelEdited} onClick={() => action(testModel)}>测试连接</button>
          <button type="button" className="service-outline" disabled={!config.configured} onClick={() => action(clearModel)}>清除配置</button></>}</div>
        </fieldset>
        {(error || notice) && <p className="service-feedback" role={error ? "alert" : "status"}>{error || notice}</p>}
      </form>
    </div>
  </section>;
}
