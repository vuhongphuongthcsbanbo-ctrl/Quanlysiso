import React, { useEffect, useMemo, useState } from 'react';
import { useAuth } from '../../context/AuthContext';
import { storageService } from '../../services/storageService';
import { sessionAttendanceRateService } from '../../services/sessionAttendanceRateService';
import { excelExportService } from '../../services/excelExportService';
import { SessionAttendanceRateRecord, SessionType } from '../../types';
import { getTodayDateString } from '../../utils/formatters';
import {
  CalendarCheck,
  ChevronDown,
  ChevronUp,
  ExternalLink,
  FileSpreadsheet,
  Lock,
  RefreshCw,
  Search,
  Sun,
  Sunset,
  CheckCircle2,
  Clock,
  AlertCircle,
} from 'lucide-react';

interface SessionRateLedgerViewProps {
  initialYear?: number;
  initialMonth?: number;
  canExport?: boolean;
  onOpenDailyReport?: (date: string, session: SessionType) => void;
}

export const SessionRateLedgerView: React.FC<SessionRateLedgerViewProps> = ({
  initialYear,
  initialMonth,
  canExport = true,
  onOpenDailyReport,
}) => {
  const { currentUser } = useAuth();
  const settings = storageService.getSettings();
  const schoolYearId = settings.schoolYear || '2026-2027';

  const defaultMonthKey = useMemo(() => {
    if (initialYear && initialMonth) {
      return `${initialYear}-${String(initialMonth).padStart(2, '0')}`;
    }
    const today = getTodayDateString();
    return today.slice(0, 7);
  }, [initialYear, initialMonth]);

  const [monthFilter, setMonthFilter] = useState<string>(defaultMonthKey);
  const [sessionFilter, setSessionFilter] = useState<'ALL' | 'MORNING' | 'AFTERNOON'>('ALL');
  const [statusFilter, setStatusFilter] = useState<'ALL' | SessionAttendanceRateRecord['status']>('ALL');
  const [onlyScheduled, setOnlyScheduled] = useState<boolean>(true);
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [expandedIds, setExpandedIds] = useState<Record<string, boolean>>({});
  const [refreshTick, setRefreshTick] = useState(0);
  const [syncMessage, setSyncMessage] = useState<string | null>(null);
  const [isSyncing, setIsSyncing] = useState(false);

  useEffect(() => {
    if (initialYear && initialMonth) {
      setMonthFilter(`${initialYear}-${String(initialMonth).padStart(2, '0')}`);
    }
  }, [initialYear, initialMonth]);

  useEffect(() => {
    const actor = currentUser?.name || settings.adminName || 'Hệ thống tự động';
    if (monthFilter !== 'ALL') {
      const [y, m] = monthFilter.split('-').map(Number);
      if (y && m) {
        sessionAttendanceRateService.rebuildMonthSessionRates(y, m, actor);
      }
    } else {
      sessionAttendanceRateService.rebuildAllSessionRatesFromHistory(actor);
    }
    setRefreshTick(t => t + 1);
  }, [monthFilter]);

  useEffect(() => {
    const onChanged = () => setRefreshTick(t => t + 1);
    window.addEventListener('thcs_banbo_reports_changed', onChanged);
    window.addEventListener('thcs_banbo_students_changed', onChanged);
    window.addEventListener('thcs_banbo_classes_changed', onChanged);
    return () => {
      window.removeEventListener('thcs_banbo_reports_changed', onChanged);
      window.removeEventListener('thcs_banbo_students_changed', onChanged);
      window.removeEventListener('thcs_banbo_classes_changed', onChanged);
    };
  }, []);

  const monthOptions = useMemo(() => {
    const parts = schoolYearId.split('-').map(Number);
    const y1 = parts[0] || 2026;
    const y2 = parts[1] || y1 + 1;
    const list = [
      { value: `${y1}-08`, label: `Tháng 8/${y1}` },
      { value: `${y1}-09`, label: `Tháng 9/${y1}` },
      { value: `${y1}-10`, label: `Tháng 10/${y1}` },
      { value: `${y1}-11`, label: `Tháng 11/${y1}` },
      { value: `${y1}-12`, label: `Tháng 12/${y1}` },
      { value: `${y2}-01`, label: `Tháng 1/${y2}` },
      { value: `${y2}-02`, label: `Tháng 2/${y2}` },
      { value: `${y2}-03`, label: `Tháng 3/${y2}` },
      { value: `${y2}-04`, label: `Tháng 4/${y2}` },
      { value: `${y2}-05`, label: `Tháng 5/${y2}` },
    ];
    if (monthFilter !== 'ALL' && !list.some(o => o.value === monthFilter)) {
      const [y, m] = monthFilter.split('-').map(Number);
      list.push({ value: monthFilter, label: `Tháng ${m}/${y}` });
    }
    return list;
  }, [schoolYearId, monthFilter]);

  const records = useMemo(() => {
    const [y, m] = monthFilter !== 'ALL' ? monthFilter.split('-').map(Number) : [undefined, undefined];
    let list = sessionAttendanceRateService.getSessionRates({
      year: y,
      month: m,
      session: sessionFilter,
      onlyScheduled,
      status: statusFilter,
    });

    if (searchQuery.trim()) {
      const q = searchQuery.toLowerCase().trim();
      list = list.filter(r =>
        `${r.date} ${r.dayOfWeekLabel} ${r.sessionLabel} ${r.scheduleReason || ''}`.toLowerCase().includes(q)
      );
    }

    return list;
  }, [monthFilter, sessionFilter, onlyScheduled, statusFilter, searchQuery, refreshTick]);

  const stats = useMemo(() => {
    const withData = records.filter(r => r.confirmedStudents > 0);
    const morningWithData = withData.filter(r => r.session === 'MORNING');
    const afternoonWithData = withData.filter(r => r.session === 'AFTERNOON');

    const calcRate = (items: SessionAttendanceRateRecord[]) => {
      const exp = items.reduce((s, r) => s + r.confirmedStudents, 0);
      const pres = items.reduce((s, r) => s + r.presentCount, 0);
      return exp > 0 ? Math.round((pres / exp) * 1000) / 10 : 0;
    };

    const morningCount = records.filter(r => r.session === 'MORNING').length;
    const afternoonCount = records.filter(r => r.session === 'AFTERNOON').length;

    return {
      totalSessions: records.length,
      morningCount,
      afternoonCount,
      recordedCount: withData.length,
      morningRate: calcRate(morningWithData),
      afternoonRate: calcRate(afternoonWithData),
      combinedRate: calcRate(withData),
      totalPresent: withData.reduce((s, r) => s + r.presentCount, 0),
      totalConfirmed: withData.reduce((s, r) => s + r.confirmedStudents, 0),
    };
  }, [records]);

  const handleRebuildAll = () => {
    setIsSyncing(true);
    const actor = currentUser?.name || settings.adminName || 'Quản trị viên';
    const synced = sessionAttendanceRateService.rebuildAllSessionRatesFromHistory(actor);
    setRefreshTick(t => t + 1);
    setSyncMessage(`Đã đồng bộ và cập nhật tỉ lệ chuyên cần của ${synced.length} buổi học từ dữ liệu điểm danh.`);
    setTimeout(() => {
      setIsSyncing(false);
      setSyncMessage(null);
    }, 4000);
  };

  const handleExportExcel = () => {
    const label = monthFilter === 'ALL' ? 'TAT_CA_THANG' : `THANG_${monthFilter}`;
    excelExportService.exportSessionRatesLedgerExcel(
      records,
      label,
      currentUser?.name || settings.adminName
    );
  };

  const toggleExpand = (id: string) => {
    setExpandedIds(prev => ({ ...prev, [id]: !prev[id] }));
  };

  const renderStatusBadge = (rec: SessionAttendanceRateRecord) => {
    switch (rec.status) {
      case 'LOCKED':
        return (
          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-bold bg-emerald-100 text-emerald-900 border border-emerald-200 whitespace-nowrap">
            <Lock className="w-3 h-3" />
            Đã khóa
          </span>
        );
      case 'OFFICIAL':
        return (
          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-bold bg-blue-100 text-blue-900 border border-blue-200 whitespace-nowrap">
            <CheckCircle2 className="w-3 h-3" />
            Chính thức ({rec.approvedClasses}/{rec.totalClasses})
          </span>
        );
      case 'PRELIMINARY':
        return (
          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-bold bg-amber-100 text-amber-900 border border-amber-200 whitespace-nowrap">
            <Clock className="w-3 h-3" />
            Sơ bộ ({rec.approvedClasses}/{rec.totalClasses} duyệt)
          </span>
        );
      default:
        return (
          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-bold bg-slate-100 text-slate-600 border border-slate-200 whitespace-nowrap">
            <AlertCircle className="w-3 h-3" />
            Chưa có dữ liệu
          </span>
        );
    }
  };

  return (
    <div className="space-y-4">
      {/* Header & Controls */}
      <div className="bg-white rounded-2xl p-4 sm:p-5 border border-slate-200 shadow-xs space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div>
            <div className="inline-flex items-center gap-1.5 text-xs font-bold text-indigo-900 bg-indigo-50 px-2.5 py-0.5 rounded-full uppercase tracking-wider">
              <CalendarCheck className="w-3.5 h-3.5" />
              <span>Sổ đối soát tỉ lệ chuyên cần từng buổi</span>
            </div>
            <h3 className="text-lg font-black text-slate-900 mt-1">
              LƯU TRỮ & KIỂM TRA TỈ LỆ CHUYÊN CẦN TỪNG BUỔI HỌC
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              Lịch học chuẩn: <strong>Buổi Sáng (Thứ 2 – Thứ 6)</strong> · <strong>Buổi Chiều (Thứ 2 – Thứ 3)</strong>.
              Mỗi buổi học được lưu riêng bản ghi tỉ lệ (%) kèm chi tiết 4 Khối và 20 Lớp để dễ kiểm tra, đối soát cuối tháng.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 text-xs">
            <button
              onClick={handleRebuildAll}
              disabled={isSyncing}
              className="px-3.5 py-2 bg-slate-900 hover:bg-slate-800 text-white rounded-xl font-bold flex items-center gap-1.5 shadow-xs cursor-pointer transition-colors"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${isSyncing ? 'animate-spin' : ''}`} />
              <span>Đồng bộ sổ tỉ lệ</span>
            </button>

            {canExport && (
              <button
                onClick={handleExportExcel}
                disabled={records.length === 0}
                className="px-3.5 py-2 bg-emerald-600 hover:bg-emerald-700 disabled:bg-emerald-300 text-white rounded-xl font-bold flex items-center gap-1.5 shadow-xs cursor-pointer transition-colors"
              >
                <FileSpreadsheet className="w-4 h-4" />
                <span>Xuất Excel Từng Buổi</span>
              </button>
            )}
          </div>
        </div>

        {/* Filters */}
        <div className="pt-3 border-t border-slate-100 flex flex-wrap items-center gap-2.5 text-xs">
          <select
            value={monthFilter}
            onChange={(e) => setMonthFilter(e.target.value)}
            className="bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 font-bold text-slate-900 cursor-pointer"
          >
            <option value="ALL">Tất cả các tháng</option>
            {monthOptions.map(opt => (
              <option key={opt.value} value={opt.value}>
                {opt.label}
              </option>
            ))}
          </select>

          <div className="flex items-center gap-1 bg-slate-100 p-1 rounded-xl font-bold">
            {(
              [
                { id: 'ALL', label: 'Tất cả buổi' },
                { id: 'MORNING', label: 'Buổi Sáng (T2–T6)' },
                { id: 'AFTERNOON', label: 'Buổi Chiều (T2–T3)' },
              ] as const
            ).map(tab => (
              <button
                key={tab.id}
                onClick={() => setSessionFilter(tab.id)}
                className={`px-2.5 py-1 rounded-lg cursor-pointer transition-colors ${
                  sessionFilter === tab.id
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value as any)}
            className="bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 font-bold text-slate-900 cursor-pointer"
          >
            <option value="ALL">Mọi trạng thái</option>
            <option value="LOCKED">Đã khóa</option>
            <option value="OFFICIAL">Chính thức (đủ 20 lớp)</option>
            <option value="PRELIMINARY">Sơ bộ (đang duyệt)</option>
            <option value="NO_DATA">Chưa có dữ liệu</option>
          </select>

          <label className="inline-flex items-center gap-1.5 px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl font-bold text-slate-700 cursor-pointer select-none">
            <input
              type="checkbox"
              checked={onlyScheduled}
              onChange={(e) => setOnlyScheduled(e.target.checked)}
              className="rounded border-slate-300 text-blue-600"
            />
            <span>Chỉ buổi có lịch học</span>
          </label>

          <div className="relative flex-1 min-w-[200px]">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-2.5" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Tìm theo ngày (2026-11-...), thứ..."
              className="w-full bg-slate-50 border border-slate-200 rounded-xl pl-8 pr-3 py-2 text-xs text-slate-900 focus:outline-hidden focus:border-blue-500"
            />
          </div>
        </div>

        {syncMessage && (
          <div className="bg-emerald-50 border border-emerald-300 text-emerald-900 px-3 py-2 rounded-xl text-xs font-bold flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
            <span>{syncMessage}</span>
          </div>
        )}
      </div>

      {/* KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="bg-white rounded-2xl p-4 border border-slate-200 shadow-xs">
          <div className="text-[11px] font-bold text-slate-500 uppercase">Số buổi theo bộ lọc</div>
          <div className="text-2xl font-black text-slate-900 mt-1 tabular-nums">{stats.totalSessions} buổi</div>
          <div className="text-[11px] text-slate-500 mt-0.5 tabular-nums">
            Sáng: <strong>{stats.morningCount}</strong> · Chiều: <strong>{stats.afternoonCount}</strong> · Đã có số liệu: <strong>{stats.recordedCount}</strong>
          </div>
        </div>

        <div className="bg-white rounded-2xl p-4 border border-amber-200 shadow-xs bg-amber-50/20">
          <div className="text-[11px] font-bold text-amber-800 uppercase flex items-center gap-1">
            <Sun className="w-3.5 h-3.5" />
            <span>TB Buổi Sáng (T2–T6)</span>
          </div>
          <div className="text-2xl font-black text-amber-950 mt-1 tabular-nums">
            {stats.morningRate.toFixed(1)}%
          </div>
          <div className="text-[11px] text-amber-700 mt-0.5">Tính riêng các buổi Sáng đã duyệt</div>
        </div>

        <div className="bg-white rounded-2xl p-4 border border-blue-200 shadow-xs bg-blue-50/20">
          <div className="text-[11px] font-bold text-blue-800 uppercase flex items-center gap-1">
            <Sunset className="w-3.5 h-3.5" />
            <span>TB Buổi Chiều (T2–T3)</span>
          </div>
          <div className="text-2xl font-black text-blue-950 mt-1 tabular-nums">
            {stats.afternoonRate.toFixed(1)}%
          </div>
          <div className="text-[11px] text-blue-700 mt-0.5">Tính riêng các buổi Chiều đã duyệt</div>
        </div>

        <div className="bg-white rounded-2xl p-4 border border-emerald-200 shadow-xs bg-emerald-50/25">
          <div className="text-[11px] font-bold text-emerald-800 uppercase">TB Tổng hợp kỳ đang lọc</div>
          <div className="text-2xl font-black text-emerald-950 mt-1 tabular-nums">
            {stats.combinedRate.toFixed(1)}%
          </div>
          <div className="text-[11px] text-emerald-700 mt-0.5 tabular-nums">
            {stats.totalPresent.toLocaleString('vi-VN')}/{stats.totalConfirmed.toLocaleString('vi-VN')} lượt có mặt
          </div>
        </div>
      </div>

      {/* Main Session Ledger Table */}
      <div className="bg-white rounded-2xl border border-slate-200 shadow-xs overflow-hidden">
        <div className="p-4 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <h4 className="text-sm font-bold text-slate-900 uppercase">
            BẢNG GHI NHẬN TỈ LỆ CHUYÊN CẦN TỪNG BUỔI ({records.length} BUỔI)
          </h4>
          <span className="text-xs text-slate-500">
            Bấm &ldquo;Chi tiết 20 lớp&rdquo; ở mỗi dòng để kiểm tra nhanh tỉ lệ từng khối và từng lớp
          </span>
        </div>

        {records.length === 0 ? (
          <div className="p-10 text-center text-slate-500 text-xs">
            <CalendarCheck className="w-10 h-10 text-slate-300 mx-auto mb-2" />
            <div className="font-bold text-slate-700">Không tìm thấy buổi học phù hợp với bộ lọc hiện tại.</div>
            <p className="text-slate-400 mt-1">
              Thầy/Cô có thể bấm &ldquo;Đồng bộ sổ tỉ lệ&rdquo; hoặc đổi bộ lọc tháng / trạng thái ở phía trên.
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs border-collapse">
              <thead>
                <tr className="bg-slate-50 text-slate-600 font-bold border-b border-slate-200 uppercase text-[11px]">
                  <th className="p-3">Ngày</th>
                  <th className="p-3">Thứ</th>
                  <th className="p-3 text-center">Buổi</th>
                  <th className="p-3 text-center">Lớp duyệt</th>
                  <th className="p-3 text-center">Sĩ số XN</th>
                  <th className="p-3 text-center">Có mặt</th>
                  <th className="p-3 text-center">Vắng (P/KP)</th>
                  <th className="p-3 text-center">% Chuyên cần</th>
                  <th className="p-3 text-center">Trạng thái</th>
                  <th className="p-3 text-center">Kiểm tra</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {records.map(rec => {
                  const isExpanded = !!expandedIds[rec.id];
                  const hasData = rec.confirmedStudents > 0;
                  return (
                    <React.Fragment key={rec.id}>
                      <tr className={`hover:bg-slate-50/90 transition-colors ${isExpanded ? 'bg-blue-50/30' : ''}`}>
                        <td className="p-3 font-mono font-bold text-slate-900 whitespace-nowrap">
                          {rec.date}
                        </td>
                        <td className="p-3 font-medium text-slate-700 whitespace-nowrap">
                          <div>{rec.dayOfWeekLabel}</div>
                          {!rec.isScheduledSession && (
                            <div className="text-[10px] text-amber-700 font-bold">Ngoài lịch chuẩn</div>
                          )}
                        </td>
                        <td className="p-3 text-center whitespace-nowrap">
                          <span
                            className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-bold ${
                              rec.session === 'MORNING'
                                ? 'bg-amber-100 text-amber-900'
                                : 'bg-blue-100 text-blue-900'
                            }`}
                          >
                            {rec.session === 'MORNING' ? (
                              <Sun className="w-3 h-3" />
                            ) : (
                              <Sunset className="w-3 h-3" />
                            )}
                            {rec.session === 'MORNING' ? 'Buổi Sáng' : 'Buổi Chiều'}
                          </span>
                        </td>
                        <td className="p-3 text-center font-bold text-slate-800 tabular-nums">
                          {rec.approvedClasses}/{rec.totalClasses}
                        </td>
                        <td className="p-3 text-center font-bold text-slate-900 tabular-nums">
                          {hasData ? `${rec.confirmedStudents} HS` : '--'}
                        </td>
                        <td className="p-3 text-center font-bold text-emerald-800 tabular-nums">
                          {hasData ? rec.presentCount : '--'}
                        </td>
                        <td className="p-3 text-center tabular-nums">
                          {hasData ? (
                            <span className="font-bold text-rose-800">
                              {rec.absentCount}{' '}
                              <span className="text-[10px] font-medium text-slate-500">
                                ({rec.excusedAbsentCount}/{rec.unexcusedAbsentCount})
                              </span>
                            </span>
                          ) : (
                            '--'
                          )}
                        </td>
                        <td className="p-3 text-center tabular-nums">
                          {hasData ? (
                            <span
                              className={`font-black text-sm ${
                                rec.attendanceRate >= 98
                                  ? 'text-emerald-700'
                                  : rec.attendanceRate >= 95
                                  ? 'text-blue-900'
                                  : 'text-amber-700'
                              }`}
                            >
                              {rec.attendanceRate.toFixed(1)}%
                            </span>
                          ) : (
                            <span className="text-slate-400">--</span>
                          )}
                        </td>
                        <td className="p-3 text-center">{renderStatusBadge(rec)}</td>
                        <td className="p-3">
                          <div className="flex items-center justify-center gap-1.5">
                            <button
                              onClick={() => toggleExpand(rec.id)}
                              className="px-2.5 py-1 bg-slate-900 hover:bg-slate-800 text-white rounded-lg font-bold text-[11px] flex items-center gap-1 cursor-pointer whitespace-nowrap"
                            >
                              {isExpanded ? (
                                <>
                                  <ChevronUp className="w-3.5 h-3.5" />
                                  <span>Thu gọn</span>
                                </>
                              ) : (
                                <>
                                  <ChevronDown className="w-3.5 h-3.5" />
                                  <span>Chi tiết 20 lớp</span>
                                </>
                              )}
                            </button>
                            {onOpenDailyReport && (
                              <button
                                onClick={() => onOpenDailyReport(rec.date, rec.session)}
                                className="p-1.5 bg-blue-50 hover:bg-blue-100 text-blue-700 rounded-lg cursor-pointer"
                                title="Mở báo cáo chi tiết buổi này"
                              >
                                <ExternalLink className="w-3.5 h-3.5" />
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>

                      {/* Expanded 4-Grade + 20-Class Inspection Panel */}
                      {isExpanded && (
                        <tr className="bg-slate-50/90">
                          <td colSpan={10} className="p-4 border-b border-slate-200">
                            <div className="space-y-3">
                              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                                <div className="text-xs font-extrabold text-slate-800 uppercase">
                                  ĐỐI SOÁT CHI TIẾT: {rec.dayOfWeekLabel} {rec.date} · {rec.sessionLabel}
                                </div>
                                <div className="text-[11px] text-slate-500">
                                  Cập nhật: <span className="font-mono">{rec.updatedAt}</span> ({rec.savedBy})
                                </div>
                              </div>

                              {/* 4-Grade Breakdown */}
                              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                                {(rec.gradeRates || []).map(g => (
                                  <div
                                    key={g.grade}
                                    className="bg-white rounded-xl p-2.5 border border-slate-200 flex items-center justify-between"
                                  >
                                    <div>
                                      <div className="text-[11px] font-bold text-slate-600">{g.gradeLabel}</div>
                                      <div className="text-[11px] text-slate-500 tabular-nums">
                                        {g.presentCount}/{g.totalStudents} HS · Vắng {g.absentCount}
                                      </div>
                                    </div>
                                    <div className="text-sm font-black text-blue-900 tabular-nums">
                                      {g.totalStudents > 0 ? `${g.attendanceRate.toFixed(1)}%` : '--'}
                                    </div>
                                  </div>
                                ))}
                              </div>

                              {/* 20-Class Table */}
                              <div className="bg-white rounded-xl border border-slate-200 overflow-x-auto">
                                <table className="w-full text-left text-[11px] border-collapse">
                                  <thead>
                                    <tr className="bg-slate-100 text-slate-600 font-bold uppercase border-b border-slate-200">
                                      <th className="p-2">Lớp</th>
                                      <th className="p-2">GVCN</th>
                                      <th className="p-2 text-center">Sĩ số</th>
                                      <th className="p-2 text-center">Có mặt</th>
                                      <th className="p-2 text-center">Vắng</th>
                                      <th className="p-2 text-center">Phép</th>
                                      <th className="p-2 text-center">K.Phép</th>
                                      <th className="p-2 text-center">Muộn</th>
                                      <th className="p-2 text-center">% Chuyên cần</th>
                                      <th className="p-2 text-center">Trạng thái</th>
                                    </tr>
                                  </thead>
                                  <tbody className="divide-y divide-slate-100">
                                    {(rec.classRates || []).map(c => {
                                      const cApproved =
                                        c.status === 'APPROVED' ||
                                        c.status === 'LOCKED' ||
                                        (c.status as string) === 'locked';
                                      return (
                                        <tr key={c.classId} className="hover:bg-slate-50">
                                          <td className="p-2 font-bold text-slate-900">{c.className}</td>
                                          <td className="p-2 text-slate-700">{c.teacherName}</td>
                                          <td className="p-2 text-center tabular-nums">{c.totalStudents}</td>
                                          <td className="p-2 text-center font-bold text-emerald-700 tabular-nums">
                                            {cApproved ? c.presentCount : '--'}
                                          </td>
                                          <td className="p-2 text-center font-bold text-rose-700 tabular-nums">
                                            {cApproved ? c.absentCount : '--'}
                                          </td>
                                          <td className="p-2 text-center tabular-nums">
                                            {cApproved ? c.excusedAbsentCount : '--'}
                                          </td>
                                          <td className="p-2 text-center tabular-nums">
                                            {cApproved ? c.unexcusedAbsentCount : '--'}
                                          </td>
                                          <td className="p-2 text-center tabular-nums">
                                            {cApproved ? c.lateCount : '--'}
                                          </td>
                                          <td className="p-2 text-center font-black text-blue-900 tabular-nums">
                                            {cApproved ? `${c.attendanceRate.toFixed(1)}%` : '--'}
                                          </td>
                                          <td className="p-2 text-center">
                                            <span
                                              className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                                                cApproved
                                                  ? 'bg-emerald-100 text-emerald-800'
                                                  : c.status === 'PENDING_APPROVAL'
                                                  ? 'bg-amber-100 text-amber-800'
                                                  : 'bg-slate-100 text-slate-500'
                                              }`}
                                            >
                                              {c.status === 'LOCKED'
                                                ? 'Đã khóa'
                                                : c.status === 'APPROVED'
                                                ? 'Đã duyệt'
                                                : c.status === 'PENDING_APPROVAL'
                                                ? 'Chờ duyệt'
                                                : 'Chưa báo cáo'}
                                            </span>
                                          </td>
                                        </tr>
                                      );
                                    })}
                                  </tbody>
                                </table>
                              </div>
                            </div>
                          </td>
                        </tr>
                      )}
                    </React.Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
};
