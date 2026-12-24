import React, { useEffect, useRef, useState } from 'react';
import { EyeIcon, EyeOffIcon } from 'lucide-react';
import { toast } from 'sonner';
import { testBitgetCredentials } from '@/api';
import { Tabs } from '@/components/JournalUI';
import { Link } from 'react-router-dom';
import { isSyncing, useSync } from '@/lib/SyncProvider';
import { BitgetStatement } from '@/components/BitgetStatement';
import { useJournal } from '@/lib/JournalProvider';
import { sources } from '@/lib/journal';
import { Input } from '@/components/ui/input';
import {
  applyBackup,
  countBackupStats,
  exportBackupFile,
  parseBackupJson,
} from '@/lib/backup';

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
      className="mono-number password"
    />
    <button
      type="button"
      onClick={onToggle}
      aria-label={visible ? '隐藏内容' : '显示内容'}
      className="absolute right-2 top-1/2 -translate-y-1/2 rounded-sm p-1.5 text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
    >
      {visible ? (
        <EyeOffIcon className="size-4" />
      ) : (
        <EyeIcon className="size-4" />
      )}
    </button>
  </div>
);

const SettingsPage: React.FC = () => {
  const { credentialsChanged, status } = useSync();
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
      const [bitget, gate] = await Promise.all([
        loadBitgetCredentials(),
        loadGateCredentials(),
      ]);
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
    void load().catch(() => toast.error('凭证读取失败，请重试'));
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
      credentialsChanged('bitget');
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
      const balanceText =
        Number.isFinite(equityValue) && equityValue > 0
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
    credentialsChanged('bitget');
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
      credentialsChanged('gate');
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
    credentialsChanged('gate');
    setGateForm({ apiKey: '', apiSecret: '' });
    setGateSaved(false);
    toast.success('已清除 Gate 凭证');
  };

  const [tab, setTab] = useState(0);
  const { all, busy, deleteTrades } = useJournal();
  const [target, choose] = useState('manual');
  const count = all.filter((t) => t.source === target).length;
  const [exporting, setExporting] = useState(false);
  const [importing, setImporting] = useState(false);
  const importInputRef = useRef<HTMLInputElement | null>(null);

  async function handleExportBackup() {
    if (exporting) return;
    setExporting(true);
    try {
      const { stats } = await exportBackupFile();
      const parts = [
        `${stats.records} 笔交易`,
        stats.diaryDays > 0 ? `${stats.diaryDays} 天每日日记` : '',
        stats.replayDays > 0 ? `${stats.replayDays} 天回放训练` : '',
        stats.wakeNotes > 0 ? `${stats.wakeNotes} 条醒记` : '',
      ].filter(Boolean);
      toast.success(`备份已生成（${parts.join('、')}）`);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      if (!/cancel/i.test(message)) {
        toast.error(`导出失败：${message}`);
      }
    } finally {
      setExporting(false);
    }
  }

  async function handleImportFile(event: React.ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file || importing) return;
    setImporting(true);
    try {
      const text = await file.text();
      const backup = parseBackupJson(text);
      const stats = countBackupStats(backup);
      const days = [
        stats.diaryDays > 0 ? `${stats.diaryDays} 天每日日记` : '',
        stats.replayDays > 0 ? `${stats.replayDays} 天回放训练` : '',
        stats.wakeNotes === null ? '' : `${stats.wakeNotes} 条醒记`,
      ].filter(Boolean);
      const exportedText = stats.exportedAt
        ? new Date(stats.exportedAt).toLocaleString('zh-CN')
        : '未知';
      if (
        !window.confirm(
          `将用备份覆盖本机当前数据：${stats.records} 笔交易${days.length ? `、${days.join('、')}` : ''}。\n` +
            `备份时间：${exportedText}\nAPI 凭证不会被覆盖。${stats.wakeNotes === null ? '此备份没有醒记，本机醒记将保留。' : ''}是否继续导入？`,
        )
      ) {
        return;
      }
      await applyBackup(backup);
      toast.success('备份已导入，正在重新加载应用');
      window.setTimeout(() => window.location.reload(), 800);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      toast.error(`导入失败：${message}`);
    } finally {
      setImporting(false);
    }
  }
  async function remove() {
    if (
      !count ||
      !confirm(
        '确认删除本机 ' +
          sources[target] +
          ' 的全部 ' +
          count +
          ' 笔交易及单笔复盘？每日总结将保留。' +
          (target === 'manual'
            ? ''
            : '之后同步会跳过这些已删除的交易，新成交仍会同步。'),
      )
    )
      return;
    if (!confirm('此操作无法撤销，仍要永久删除这 ' + count + ' 笔交易吗？'))
      return;
    if (await deleteTrades(all.filter((t) => t.source === target)))
      toast.success('已清除所选来源的交易');
  }
  const bitget = tab === 0;
  const fields = bitget
    ? ['apiKey', 'apiSecret', 'passphrase']
    : ['apiKey', 'apiSecret'];
  const saving =
    savingBitget ||
    savingGate ||
    status[bitget ? 'bitget' : 'gate'].phase === 'saving';
  return (
    <div className="stack editor">
      <section className="panel stack">
        <div className="line">
          <h2>交易所连接</h2>
          <Link className="textBtn" to="/sync">
            同步状态
          </Link>
        </div>
        <Tabs
          items={['Bitget', 'Gate']}
          value={tab}
          change={(i) => {
            setTab(i);
            setShowBitgetKey(false);
            setShowBitgetSecret(false);
            setShowBitgetPassphrase(false);
            setShowGateKey(false);
            setShowGateSecret(false);
          }}
          label="交易所"
        />
        <div className="line">
          <strong>{bitget ? 'Bitget CFD' : 'Gate TradFi'}</strong>
          <small>
            {(bitget ? bitgetSaved : gateSaved) ? '已配置' : '未配置'}
          </small>
        </div>
        <p className="hint">
          保存后立即同步，下次打开应用会自动更新。手动记录无需配置。凭证明文保存在本机，请仅使用只读权限。模拟盘和实盘记录共用同一来源，请勿混用账户。
        </p>
        {bitget && (
          <Tabs
            items={['模拟盘', '实盘']}
            value={bitgetForm.demo ? 0 : 1}
            label="运行模式"
            change={(i) => setBitgetForm({ ...bitgetForm, demo: i === 0 })}
          />
        )}
        {fields.map((field, i) => {
          const name = ['API Key', 'API Secret', 'Passphrase'][i];
          const visible = (
            bitget
              ? [showBitgetKey, showBitgetSecret, showBitgetPassphrase]
              : [showGateKey, showGateSecret]
          )[i];
          const toggle = (
            bitget
              ? [setShowBitgetKey, setShowBitgetSecret, setShowBitgetPassphrase]
              : [setShowGateKey, setShowGateSecret]
          )[i];
          return (
            <div key={tab + field}>
              <label htmlFor={field}>{name}</label>
              <PasswordInput
                id={field}
                value={(bitget ? bitgetForm : gateForm)[field]}
                visible={visible}
                onToggle={() => toggle(!visible)}
                placeholder={name}
                onChange={(value) =>
                  bitget
                    ? setBitgetForm({ ...bitgetForm, [field]: value })
                    : setGateForm({ ...gateForm, [field]: value })
                }
              />
            </div>
          );
        })}
        <button
          className="primaryBtn"
          disabled={!loaded || saving}
          onClick={bitget ? handleSaveBitget : handleSaveGate}
        >
          {saving ? '保存中' : '保存凭证'}
        </button>
        <div className="line">
          {bitget && (
            <button
              className="textBtn"
              disabled={!loaded || testingBitget}
              onClick={handleTestBitget}
            >
              {testingBitget ? '连接中' : '测试连接'}
            </button>
          )}
          <button
            className="textBtn delete"
            disabled={saving || !(bitget ? bitgetSaved : gateSaved)}
            onClick={() =>
              void (bitget ? handleClearBitget() : handleClearGate()).catch(
                () => toast.error('清除失败'),
              )
            }
          >
            清除凭证
          </button>
        </div>
      </section>
      <section className="panel stack">
        <div className="line">
          <h2>本机数据</h2>
          <small>共 {all.length} 笔</small>
        </div>
        <p className="hint">
          交易、日记、回放训练与醒记分别保存在本机。卸载、清除应用数据可能永久丢失记录。与电脑版各自独立。
        </p>
        <div className="backupActions">
          <button
            type="button"
            className="secondaryBtn"
            disabled={exporting}
            onClick={() => void handleExportBackup()}
          >
            {exporting ? '生成备份中…' : '导出备份'}
          </button>
          <button
            type="button"
            className="secondaryBtn"
            disabled={importing}
            onClick={() => importInputRef.current?.click()}
          >
            {importing ? '导入中…' : '导入备份'}
          </button>
          <input
            ref={importInputRef}
            type="file"
            accept=".json,application/json"
            hidden
            onChange={(event) => void handleImportFile(event)}
          />
        </div>
        <p className="hint">
          备份包含交易记录、单笔复盘、每日日记、回放训练、醒记、仓位测算偏好和订单时间缓存；不包含
          API 凭证（换机或重装后需重新填写凭证）。固定签名版本之后可直接覆盖安装升级，数据自动保留。
        </p>
        <details>
          <summary>按来源清除交易记录</summary>
          <div className="stack">
            <select
              aria-label="要清除的来源"
              value={target}
              onChange={(e) => choose(e.target.value)}
            >
              {Object.entries(sources)
                .filter(([k]) => k !== 'all')
                .map(([k, v]) => (
                  <option key={k} value={k}>
                    {v}
                  </option>
                ))}
            </select>
            <button
              className="secondaryBtn delete"
              disabled={busy || !count}
              onClick={remove}
            >
              删除所选来源的 {count} 笔交易
            </button>
          </div>
        </details>
        <BitgetStatement syncing={isSyncing(status.bitget)} />
      </section>
    </div>
  );
};
export default SettingsPage;
