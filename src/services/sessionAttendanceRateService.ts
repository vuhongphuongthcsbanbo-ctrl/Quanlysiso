import {
  AttendanceReport,
  SessionAttendanceRateClassItem,
  SessionAttendanceRateGradeItem,
  SessionAttendanceRateRecord,
  SessionType,
  getSessionDisplayName,
  normalizeSession,
} from '../types';
import { storageService } from './storageService';
import { schoolCalendarService } from './schoolCalendarService';
import { calculateAttendanceRate, calculatePercentage } from './reportCalculationService';
import { getTodayDateString } from '../utils/formatters';

export interface SessionRateFilter {
  year?: number;
  month?: number;
  startDate?: string;
  endDate?: string;
  session?: 'ALL' | 'MORNING' | 'AFTERNOON';
  onlyScheduled?: boolean;
  status?: 'ALL' | SessionAttendanceRateRecord['status'];
}

class SessionAttendanceRateService {
  private formatTimestamp(dateObj: Date = new Date()): string {
    const pad = (n: number) => String(n).padStart(2, '0');
    return `${dateObj.getFullYear()}-${pad(dateObj.getMonth() + 1)}-${pad(dateObj.getDate())} ${pad(
      dateObj.getHours()
    )}:${pad(dateObj.getMinutes())}:${pad(dateObj.getSeconds())}`;
  }

  public getRecordId(date: string, session: SessionType): string {
    const normSession = normalizeSession(session);
    return `rate_${date}_${normSession}`;
  }

  /**
   * Tính toán và dựng bản ghi tỉ lệ chuyên cần riêng cho một buổi học (date, session)
   */
  public buildSessionRateRecord(
    date: string,
    session: SessionType,
    actorName: string = 'Hệ thống tự động'
  ): SessionAttendanceRateRecord {
    const normSession = normalizeSession(session);
    const settings = storageService.getSettings();
    const schoolYearId = settings.schoolYear || '2026-2027';
    const scheduleCheck = schoolCalendarService.isSessionAttendanceRequired(date, normSession, settings);
    const dayOfWeek = schoolCalendarService.getDayOfWeek(date);
    const dayOfWeekLabel = schoolCalendarService.getDayOfWeekLabel(dayOfWeek);

    const classes = storageService.getClasses().filter(c => c.isActive);
    const allStudents = storageService.getStudents().filter(s => s.status === 'active');
    const reports = storageService.getReportsByDate(date, normSession);
    const savedOfficial = storageService.getDailyOfficialReport(date, normSession);
    const existing = storageService.getSessionAttendanceRate(date, normSession);

    const reportMap = new Map<string, AttendanceReport>();
    reports.forEach(r => reportMap.set(r.classId, r));

    let submittedClasses = 0;
    let approvedClasses = 0;
    let lockedClasses = 0;
    let confirmedStudents = 0;
    let presentCount = 0;
    let absentCount = 0;
    let excusedAbsentCount = 0;
    let unexcusedAbsentCount = 0;
    let lateCount = 0;
    let boardingTotal = 0;
    let boardingPresent = 0;
    let nonBoardingTotal = 0;
    let nonBoardingPresent = 0;

    const classRates: SessionAttendanceRateClassItem[] = classes.map(cls => {
      const rep = reportMap.get(cls.id);
      const clsStudents = allStudents.filter(s => s.classId === cls.id || s.className === cls.name);
      const clsTotal = rep?.totalStudents ?? clsStudents.length ?? cls.totalStudents ?? 0;

      const repStatus = rep?.status || 'NOT_SUBMITTED';
      const isSubmitted = !!rep && repStatus !== 'NOT_SUBMITTED' && (repStatus as string) !== 'not_reported';
      const isApproved =
        !!rep && (repStatus === 'APPROVED' || repStatus === 'LOCKED' || (repStatus as string) === 'locked');
      const isLocked = !!rep && (repStatus === 'LOCKED' || (repStatus as string) === 'locked');

      if (isSubmitted) submittedClasses++;
      if (isApproved) approvedClasses++;
      if (isLocked) lockedClasses++;

      const cPresent = isApproved ? rep.presentCount : 0;
      const cAbsent = isApproved ? rep.absentCount : 0;
      const cExcused = isApproved ? (rep.excusedAbsentCount ?? rep.absentExcusedCount ?? 0) : 0;
      const cUnexcused = isApproved ? (rep.unexcusedAbsentCount ?? rep.absentUnexcusedCount ?? 0) : 0;
      const cLate = isApproved ? (rep.lateCount || 0) : 0;

      if (isApproved) {
        confirmedStudents += clsTotal;
        presentCount += cPresent;
        absentCount += cAbsent;
        excusedAbsentCount += cExcused;
        unexcusedAbsentCount += cUnexcused;
        lateCount += cLate;

        boardingTotal += rep.boardingTotal || 0;
        boardingPresent += rep.boardingPresent || 0;
        nonBoardingTotal += rep.nonBoardingTotal ?? rep.dayTotal ?? 0;
        nonBoardingPresent += rep.nonBoardingPresent ?? rep.dayPresent ?? 0;
      }

      return {
        classId: cls.id,
        className: cls.name,
        grade: cls.grade,
        teacherName: rep?.teacherName || cls.teacherName || 'Chưa phân công',
        totalStudents: clsTotal,
        presentCount: cPresent,
        absentCount: cAbsent,
        excusedAbsentCount: cExcused,
        unexcusedAbsentCount: cUnexcused,
        lateCount: cLate,
        attendanceRate: isApproved ? calculateAttendanceRate(clsTotal, cPresent) : 0,
        status: repStatus,
      };
    });

    const gradeRates: SessionAttendanceRateGradeItem[] = [6, 7, 8, 9].map(grade => {
      const gItems = classRates.filter(c => c.grade === grade);
      const gConfirmed = gItems
        .filter(c => c.status === 'APPROVED' || c.status === 'LOCKED' || (c.status as string) === 'locked')
        .reduce((sum, c) => sum + c.totalStudents, 0);
      const gPresent = gItems.reduce((sum, c) => sum + c.presentCount, 0);
      const gAbsent = gItems.reduce((sum, c) => sum + c.absentCount, 0);
      return {
        grade,
        gradeLabel: `Khối ${grade}`,
        totalStudents: gConfirmed,
        presentCount: gPresent,
        absentCount: gAbsent,
        attendanceRate: calculateAttendanceRate(gConfirmed, gPresent),
      };
    });

    let status: SessionAttendanceRateRecord['status'] = 'NO_DATA';
    if (
      savedOfficial?.reportStatus === 'LOCKED' ||
      (classes.length > 0 && lockedClasses === classes.length)
    ) {
      status = 'LOCKED';
    } else if (classes.length > 0 && approvedClasses === classes.length) {
      status = 'OFFICIAL';
    } else if (approvedClasses > 0 || submittedClasses > 0) {
      status = 'PRELIMINARY';
    }

    const nowTs = this.formatTimestamp();
    const totalStudentsRoster = allStudents.length || classes.reduce((s, c) => s + (c.totalStudents || 0), 0);

    return {
      id: existing?.id || this.getRecordId(date, normSession),
      date,
      dayOfWeek,
      dayOfWeekLabel,
      session: normSession,
      sessionLabel: getSessionDisplayName(normSession),
      schoolYearId,
      isScheduledSession: scheduleCheck.required,
      scheduleReason: scheduleCheck.reason,
      totalClasses: classes.length,
      submittedClasses,
      approvedClasses,
      lockedClasses,
      totalStudentsRoster,
      confirmedStudents,
      presentCount,
      absentCount,
      excusedAbsentCount,
      unexcusedAbsentCount,
      lateCount,
      boardingTotal,
      boardingPresent,
      nonBoardingTotal,
      nonBoardingPresent,
      attendanceRate: calculateAttendanceRate(confirmedStudents, presentCount),
      absentRate: calculatePercentage(absentCount, confirmedStudents),
      boardingRate: calculatePercentage(boardingPresent, boardingTotal),
      status,
      classRates,
      gradeRates,
      savedAt: nowTs,
      savedBy: actorName,
      updatedAt: nowTs,
    };
  }

  /**
   * Đồng bộ và lưu tỉ lệ chuyên cần của một buổi học vào kho lưu trữ
   */
  public syncSessionRateFromReports(
    date: string,
    session: SessionType,
    actorName: string = 'Hệ thống tự động',
    options?: { silent?: boolean; saveIfNoData?: boolean }
  ): SessionAttendanceRateRecord | null {
    if (!date) return null;
    const normSession = normalizeSession(session);
    const record = this.buildSessionRateRecord(date, normSession, actorName);

    if (record.status === 'NO_DATA' && !options?.saveIfNoData) {
      const existing = storageService.getSessionAttendanceRate(date, normSession);
      if (!existing) return null;
    }

    storageService.saveSessionAttendanceRate(record, { silent: options?.silent });
    return record;
  }

  /**
   * Tạo/Cập nhật sổ tỉ lệ từng buổi cho toàn bộ các buổi có lịch học trong tháng (đến ngày hiện tại hoặc cả tháng nếu tháng đã qua)
   */
  public rebuildMonthSessionRates(
    year: number,
    month: number,
    actorName: string = 'Hệ thống tự động',
    options?: { includeFutureDates?: boolean }
  ): SessionAttendanceRateRecord[] {
    const settings = storageService.getSettings();
    const todayStr = getTodayDateString();
    const daysInMonth = new Date(year, month, 0).getDate();
    const mStr = String(month).padStart(2, '0');
    const allReports = storageService.getReports();
    const reportKeySet = new Set(
      allReports
        .filter(r => r.date.startsWith(`${year}-${mStr}`))
        .map(r => `${r.date}_${normalizeSession(r.session)}`)
    );

    const recordsToSave: SessionAttendanceRateRecord[] = [];
    for (let d = 1; d <= daysInMonth; d++) {
      const dateStr = `${year}-${mStr}-${String(d).padStart(2, '0')}`;
      if (!options?.includeFutureDates && dateStr > todayStr) continue;

      (['MORNING', 'AFTERNOON'] as const).forEach(sess => {
        const req = schoolCalendarService.isSessionAttendanceRequired(dateStr, sess, settings);
        const hasReports = reportKeySet.has(`${dateStr}_${sess}`);
        if (req.required || hasReports) {
          recordsToSave.push(this.buildSessionRateRecord(dateStr, sess, actorName));
        }
      });
    }

    if (recordsToSave.length > 0) {
      storageService.saveSessionAttendanceRatesBatch(recordsToSave);
    }
    return recordsToSave;
  }

  /**
   * Quét toàn bộ lịch sử báo cáo để đồng bộ sổ lưu tỉ lệ từng buổi
   */
  public rebuildAllSessionRatesFromHistory(actorName: string = 'Hệ thống tự động'): SessionAttendanceRateRecord[] {
    const allReports = storageService.getReports();
    const officialReports = storageService.getAllDailyOfficialReports();
    const monthSet = new Set<string>();
    const pairMap = new Map<string, { date: string; session: 'MORNING' | 'AFTERNOON' }>();

    const todayStr = getTodayDateString();
    if (todayStr.length >= 7) {
      monthSet.add(todayStr.slice(0, 7));
    }

    allReports.forEach(r => {
      if (!r.date) return;
      const sess = normalizeSession(r.session);
      pairMap.set(`${r.date}_${sess}`, { date: r.date, session: sess });
      monthSet.add(r.date.slice(0, 7));
    });

    officialReports.forEach(o => {
      if (!o.date) return;
      const sess = normalizeSession(o.session);
      pairMap.set(`${o.date}_${sess}`, { date: o.date, session: sess });
      monthSet.add(o.date.slice(0, 7));
    });

    const settings = storageService.getSettings();
    monthSet.forEach(ym => {
      const [yStr, mStr] = ym.split('-');
      const year = Number(yStr);
      const month = Number(mStr);
      if (!year || !month) return;
      const daysInMonth = new Date(year, month, 0).getDate();
      for (let d = 1; d <= daysInMonth; d++) {
        const dateStr = `${yStr}-${mStr}-${String(d).padStart(2, '0')}`;
        if (dateStr > todayStr) continue;
        (['MORNING', 'AFTERNOON'] as const).forEach(sess => {
          const req = schoolCalendarService.isSessionAttendanceRequired(dateStr, sess, settings);
          if (req.required) {
            pairMap.set(`${dateStr}_${sess}`, { date: dateStr, session: sess });
          }
        });
      }
    });

    const batch: SessionAttendanceRateRecord[] = [];
    pairMap.forEach(({ date, session }) => {
      batch.push(this.buildSessionRateRecord(date, session, actorName));
    });

    if (batch.length > 0) {
      storageService.saveSessionAttendanceRatesBatch(batch);
    }
    return batch;
  }

  /**
   * Truy vấn danh sách tỉ lệ chuyên cần từng buổi đã lưu với bộ lọc linh hoạt
   */
  public getSessionRates(filter?: SessionRateFilter): SessionAttendanceRateRecord[] {
    let list = storageService.getSessionAttendanceRates();
    if (!filter) return list;

    if (filter.year && filter.month) {
      const prefix = `${filter.year}-${String(filter.month).padStart(2, '0')}`;
      list = list.filter(r => r.date.startsWith(prefix));
    } else if (filter.year) {
      const prefix = `${filter.year}-`;
      list = list.filter(r => r.date.startsWith(prefix));
    }

    if (filter.startDate) {
      list = list.filter(r => r.date >= filter.startDate!);
    }
    if (filter.endDate) {
      list = list.filter(r => r.date <= filter.endDate!);
    }
    if (filter.session && filter.session !== 'ALL') {
      list = list.filter(r => r.session === filter.session);
    }
    if (filter.onlyScheduled) {
      list = list.filter(r => r.isScheduledSession);
    }
    if (filter.status && filter.status !== 'ALL') {
      list = list.filter(r => r.status === filter.status);
    }

    return list;
  }
}

export const sessionAttendanceRateService = new SessionAttendanceRateService();
