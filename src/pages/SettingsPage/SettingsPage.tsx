import React, { useEffect, useState } from 'react';
import {
  EyeIcon,
  EyeOffIcon,
  KeyRoundIcon,
  LoaderCircleIcon,
  SaveIcon,
  ShieldCheckIcon,
  Trash2Icon,
} from 'lucide-react';
import { toast } from 'sonner';
import { testBitgetCredentials } from '@/api';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  DEFAULT_BITGET_BASE_URL,
  DEFAULT_GATE_BASE_URL,
  clearBitgetCredentials,
  clearGateCredentials,
  loadBitgetCredentials,
  loadGateCredentials,
  saveBitgetCredentials,
  saveGateCredentials,
} from '@/lib/credentials';

interface IPasswordInputProps {
  id: string;
  value: string;
  placeholder: string;
  visible: boolean;
  onToggle: () => void;
  onChange: (value: string) => void;
  autoComplete?: string;
}

const PasswordInput: React.FC<IPasswordInputProps> = ({
  id,
  value,
  placeholder,
  visible,
  onToggle,
  onChange,
  autoComplete = 'off',
}) => (
  <div className="relative">
    <Input
      id={id}
      type={visible ? 'text' : 'password'}
      value={value}
      placeholder={placeholder}
      autoComplete={autoComplete}
      autoCapitalize="off"
      autoCorrect="off"
      spellCheck={false}
      onChange={(event) => onChange(event.target.value)}
      className="mono-number pr-10"
    />
    <button
      type="button"
      onClick={onToggle}
      aria-label={visible ? '隐藏内容' : '显示内容'}
      className="absolute right-2 top-1/2 -translate-y-1/2 rounded-sm p-1.5 text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
    >
      {visible ? <EyeOffIcon className="size-4" /> : <EyeIcon className="size-4" />}
    </button>
  </div>
);

const SettingsPage: React.FC = () => {
  const [bitgetForm, setBitgetForm] = useState({
    apiKey: '',
    apiSecret: '',
    passphrase: '',
    demo: true,
  });
  const [bitgetSaved, setBitgetSaved] = useState(false);
  const [showBitgetKey, setShowBitgetKey] = useState(false);
  const [showBitgetSecret, setShowBitgetSecret] = useState(false);
  const [showBitgetPassphrase, setShowBitgetPassphrase] = useState(false);
  const [savingBitget, setSavingBitget] = useState(false);
  const [testingBitget, setTestingBitget] = useState(false);

  const [gateForm, setGateForm] = useState({ apiKey: '', apiSecret: '' });
  const [gateSaved, setGateSaved] = useState(false);
  const [showGateKey, setShowGateKey] = useState(false);
  const [showGateSecret, setShowGateSecret] = useState(false);
  const [savingGate, setSavingGate] = useState(false);

  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      const [bitget, gate] = await Promise.all([loadBitgetCredentials(), loadGateCredentials()]);
      if (cancelled) return;
      if (bitget) {
        setBitgetForm({
          apiKey: bitget.apiKey,
          apiSecret: bitget.apiSecret,
          passphrase: bitget.passphrase,
          demo: bitget.demo !== false,
        });
        setBitgetSaved(true);
      }
      if (gate) {
        setGateForm({ apiKey: gate.apiKey, apiSecret: gate.apiSecret });
        setGateSaved(true);
      }
      setLoaded(true);
    };
    void load();
    return () => {
      cancelled = true;
    };
  }, []);

  const validateBitget = () => {
    if (
      !bitgetForm.apiKey.trim() ||
      !bitgetForm.apiSecret.trim() ||
      !bitgetForm.passphrase.trim()
    ) {
      toast.error('请填写完整的 Bitget API Key、Secret 和 Passphrase');
      return false;
    }
    return true;
  };

  const handleSaveBitget = async () => {
    if (!validateBitget() || savingBitget) return;
    setSavingBitget(true);
    try {
      await saveBitgetCredentials({
        apiKey: bitgetForm.apiKey,
        apiSecret: bitgetForm.apiSecret,
        passphrase: bitgetForm.passphrase,
        demo: bitgetForm.demo,
        baseUrl: DEFAULT_BITGET_BASE_URL,
      });
      setBitgetSaved(true);
      toast.success('Bitget 凭证已保存到本机');
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      toast.error(`保存失败：${message}`);
    } finally {
      setSavingBitget(false);
    }
  };

  const handleTestBitget = async () => {
    if (!validateBitget() || testingBitget) return;
    setTestingBitget(true);
    try {
      const detail = await testBitgetCredentials({
        apiKey: bitgetForm.apiKey,
        apiSecret: bitgetForm.apiSecret,
        passphrase: bitgetForm.passphrase,
        demo: bitgetForm.demo,
        baseUrl: DEFAULT_BITGET_BASE_URL,
      });
      const equityValue = Number(detail.equity || detail.balance || 0);
      const balanceText = Number.isFinite(equityValue) && equityValue > 0
        ? `，账户净资产 $${equityValue.toLocaleString('zh-CN', {
            minimumFractionDigits: 2,
            maximumFractionDigits: 2,
          })}`
        : '';
      toast.success(`Bitget 连接成功${balanceText}`);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      toast.error(`连接失败：${message}`);
    } finally {
      setTestingBitget(false);
    }
  };

  const handleClearBitget = async () => {
    if (!window.confirm('确认清除本机保存的 Bitget 凭证？')) return;
    await clearBitgetCredentials();
    setBitgetForm({ apiKey: '', apiSecret: '', passphrase: '', demo: true });
    setBitgetSaved(false);
    toast.success('已清除 Bitget 凭证');
  };

  const handleSaveGate = async () => {
    if (!gateForm.apiKey.trim() || !gateForm.apiSecret.trim()) {
      toast.error('请填写完整的 Gate API Key 和 Secret');
      return;
    }
    if (savingGate) return;
    setSavingGate(true);
    try {
      await saveGateCredentials({
        apiKey: gateForm.apiKey,
        apiSecret: gateForm.apiSecret,
        baseUrl: DEFAULT_GATE_BASE_URL,
      });
      setGateSaved(true);
      toast.success('Gate 凭证已保存到本机');
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      toast.error(`保存失败：${message}`);
    } finally {
      setSavingGate(false);
    }
  };

  const handleClearGate = async () => {
    if (!window.confirm('确认清除本机保存的 Gate 凭证？')) return;
    await clearGateCredentials();
    setGateForm({ apiKey: '', apiSecret: '' });
    setGateSaved(false);
    toast.success('已清除 Gate 凭证');
  };

  return (
    <>
      <style>{`
        .mono-number {
          font-family: 'JetBrains Mono', monospace;
          font-feature-settings: 'tnum';
        }
      `}</style>

      <section className="mx-auto w-full max-w-3xl space-y-6">
        <div>
          <h1 className="text-2xl font-bold text-foreground">设置</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            配置交易所 API 凭证。所有数据与密钥只保存在本机，用于 App 直接同步交易记录
          </p>
        </div>

        <Card className="rounded-sm shadow-sm">
          <CardHeader className="border-b border-border">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <CardTitle className="flex items-center gap-2 text-base font-semibold">
                <span className="h-4 w-1 rounded-full bg-primary" />
                Bitget API 凭证
              </CardTitle>
              <Badge
                variant="outline"
                className={
                  bitgetSaved
                    ? 'rounded-full border-green-200 bg-green-50 text-green-700'
                    : 'rounded-full border-border bg-muted text-muted-foreground'
                }
              >
                {bitgetSaved ? '已配置' : '未配置'}
              </Badge>
            </div>
          </CardHeader>
          <CardContent className="space-y-5 p-5">
            <div className="space-y-2">
              <Label>运行模式</Label>
              <div className="grid grid-cols-2 gap-3" role="group" aria-label="Bitget 运行模式">
                <button
                  type="button"
                  aria-pressed={bitgetForm.demo}
                  onClick={() => setBitgetForm((prev) => ({ ...prev, demo: true }))}
                  className={`rounded-sm border px-3 py-2.5 text-left transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-primary ${
                    bitgetForm.demo
                      ? 'border-primary bg-primary text-primary-foreground'
                      : 'border-border bg-card text-foreground hover:bg-accent'
                  }`}
                >
                  <span className="block text-sm font-medium">模拟盘（Demo）</span>
                  <span
                    className={`mt-0.5 block text-xs ${
                      bitgetForm.demo ? 'text-primary-foreground/80' : 'text-muted-foreground'
                    }`}
                  >
                    推荐，使用模拟盘 API Key
                  </span>
                </button>
                <button
                  type="button"
                  aria-pressed={!bitgetForm.demo}
                  onClick={() => setBitgetForm((prev) => ({ ...prev, demo: false }))}
                  className={`rounded-sm border px-3 py-2.5 text-left transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-primary ${
                    !bitgetForm.demo
                      ? 'border-primary bg-primary text-primary-foreground'
                      : 'border-border bg-card text-foreground hover:bg-accent'
                  }`}
                >
                  <span className="block text-sm font-medium">实盘（Live）</span>
                  <span
                    className={`mt-0.5 block text-xs ${
                      !bitgetForm.demo ? 'text-primary-foreground/80' : 'text-muted-foreground'
                    }`}
                  >
                    使用真实资金账户凭证
                  </span>
                </button>
              </div>
              {!bitgetForm.demo && (
                <p className="text-xs text-amber-700">
                  实盘模式会直接读取真实账户数据，请确认你了解风险并妥善保管 API 凭证
                </p>
              )}
            </div>

            <div className="space-y-2">
              <Label htmlFor="bitget-api-key">API Key</Label>
              <PasswordInput
                id="bitget-api-key"
                value={bitgetForm.apiKey}
                placeholder="Bitget API Key"
                visible={showBitgetKey}
                onToggle={() => setShowBitgetKey((prev) => !prev)}
                onChange={(value) => setBitgetForm((prev) => ({ ...prev, apiKey: value }))}
              />
            </div>

            <div className="space-y-2">
              <Label htmlFor="bitget-api-secret">API Secret</Label>
              <PasswordInput
                id="bitget-api-secret"
                value={bitgetForm.apiSecret}
                placeholder="Bitget API Secret"
                visible={showBitgetSecret}
                onToggle={() => setShowBitgetSecret((prev) => !prev)}
                onChange={(value) => setBitgetForm((prev) => ({ ...prev, apiSecret: value }))}
              />
            </div>

            <div className="space-y-2">
              <Label htmlFor="bitget-passphrase">Passphrase（API 口令）</Label>
              <PasswordInput
                id="bitget-passphrase"
                value={bitgetForm.passphrase}
                placeholder="创建 API Key 时设置的口令"
                visible={showBitgetPassphrase}
                onToggle={() => setShowBitgetPassphrase((prev) => !prev)}
                onChange={(value) => setBitgetForm((prev) => ({ ...prev, passphrase: value }))}
              />
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <Button onClick={handleSaveBitget} disabled={!loaded || savingBitget}>
                {savingBitget ? (
                  <LoaderCircleIcon className="size-4 animate-spin" />
                ) : (
                  <SaveIcon className="size-4" />
                )}
                保存凭证
              </Button>
              <Button
                variant="outline"
                onClick={handleTestBitget}
                disabled={!loaded || testingBitget}
              >
                {testingBitget ? (
                  <LoaderCircleIcon className="size-4 animate-spin" />
                ) : (
                  <KeyRoundIcon className="size-4" />
                )}
                测试连接
              </Button>
              <Button
                variant="ghost"
                onClick={handleClearBitget}
                disabled={!bitgetSaved}
                className="text-muted-foreground hover:text-foreground"
              >
                <Trash2Icon className="size-4" />
                清除凭证
              </Button>
            </div>
            <p className="text-xs leading-relaxed text-muted-foreground">
              同步和余额读取由 App 直接请求 Bitget 接口（模拟盘会附带 paptrading 标识）；请确保手机已开启可访问
              Bitget 的网络/代理后再点击「同步 Bitget」。
            </p>
          </CardContent>
        </Card>

        <Card className="rounded-sm shadow-sm">
          <CardHeader className="border-b border-border">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <CardTitle className="flex items-center gap-2 text-base font-semibold">
                <span className="h-4 w-1 rounded-full bg-primary" />
                Gate API 凭证（可选）
              </CardTitle>
              <Badge
                variant="outline"
                className={
                  gateSaved
                    ? 'rounded-full border-green-200 bg-green-50 text-green-700'
                    : 'rounded-full border-border bg-muted text-muted-foreground'
                }
              >
                {gateSaved ? '已配置' : '未配置'}
              </Badge>
            </div>
          </CardHeader>
          <CardContent className="space-y-5 p-5">
            <p className="text-sm text-muted-foreground">
              仅在交易记录页使用「同步今日 TradFi 订单」时需要。不配置不影响手动记录、Bitget
              同步、统计分析与仓位计算。
            </p>
            <div className="space-y-2">
              <Label htmlFor="gate-api-key">API Key</Label>
              <PasswordInput
                id="gate-api-key"
                value={gateForm.apiKey}
                placeholder="Gate API Key"
                visible={showGateKey}
                onToggle={() => setShowGateKey((prev) => !prev)}
                onChange={(value) => setGateForm((prev) => ({ ...prev, apiKey: value }))}
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="gate-api-secret">API Secret</Label>
              <PasswordInput
                id="gate-api-secret"
                value={gateForm.apiSecret}
                placeholder="Gate API Secret"
                visible={showGateSecret}
                onToggle={() => setShowGateSecret((prev) => !prev)}
                onChange={(value) => setGateForm((prev) => ({ ...prev, apiSecret: value }))}
              />
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Button onClick={handleSaveGate} disabled={!loaded || savingGate}>
                {savingGate ? (
                  <LoaderCircleIcon className="size-4 animate-spin" />
                ) : (
                  <SaveIcon className="size-4" />
                )}
                保存凭证
              </Button>
              <Button
                variant="ghost"
                onClick={handleClearGate}
                disabled={!gateSaved}
                className="text-muted-foreground hover:text-foreground"
              >
                <Trash2Icon className="size-4" />
                清除凭证
              </Button>
            </div>
          </CardContent>
        </Card>

        <Card className="rounded-sm shadow-sm">
          <CardHeader className="border-b border-border">
            <CardTitle className="flex items-center gap-2 text-base font-semibold">
              <span className="h-4 w-1 rounded-full bg-primary" />
              数据与安全说明
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-3 p-5">
            <div className="flex items-start gap-2 text-sm text-foreground">
              <ShieldCheckIcon className="mt-0.5 size-4 shrink-0 text-primary" />
              <p className="leading-relaxed">
                所有交易记录、复盘笔记、API 凭证都只保存在这台手机的 App 本地存储中，不会上传到任何服务器；
                电脑版与手机版互不影响、各自独立保存。
              </p>
            </div>
            <ul className="list-disc space-y-1.5 pl-5 text-xs leading-relaxed text-muted-foreground">
              <li>卸载 App 或在系统设置中清除应用数据，会同时删除本机交易记录和凭证，请谨慎操作。</li>
              <li>建议只填写 Bitget 模拟盘 API Key；不要把真实资金账户的密钥长期放在手机上。</li>
              <li>API 凭证按明文保存在 App 的本地存储里，如怀疑泄露请立即到交易所作废并重新生成。</li>
              <li>Bitget/Gate 同步需要手机网络能够访问对应交易所接口；App 会自动使用手机系统 VPN/代理。</li>
            </ul>
          </CardContent>
        </Card>
      </section>
    </>
  );
};

export default SettingsPage;
