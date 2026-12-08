import { SessionType, normalizeSession, SessionAttendanceRateRecord } from '../types';
import { storageService } from './storageService';
import {
  calculateAttendanceRate,
  calculatePercentage,
  filterApprovedReports,
  isSchoolSession,
} from './reportCalculationService';
import { sessionAttendanceRateService } from './sessionAttendanceRateService';

export interface FrequentAbsentStudent {
  studentId: string;
  studentName: string;
  studentCode: string;
  className: string;
  grade: number;
  boardingType: string;
  excusedCount: number;
  unexcusedCount: number;
  lateCount: number;
  totalAbsent: number;
  lastAbsentDate: string;
  lastReason?: string;
}

export interface MonthlyClassStat {
  classId: string;
  className: string;
  grade: number;
  teacherName: string;
  totalStudents: number;
  schoolDaysCount: number;
  expectedSessions: number;
  presentSessions: number;
  absentSessions: number;
  excusedSessions: number;
  unexcusedSessions: number;
  lateCount: number;
  earlyLeaveCount: number;
  boardingExpected: number;
  boardingPresent: number;
  boardingAbsent: number;
  attendanceRate: number;
  absentRate: number;
  excusedRate: number;
  unexcusedRate: number;
  lateRate: number;
  boardingRate: number;
}

export interface MonthlyCombinedClassStat extends MonthlyClassStat {
  morningSchoolDaysCount: number;
  morningExpected: number;
  morningPresent: number;
  morningAbsent: number;
  morningAttendanceRate: number;
  afternoonSchoolDaysCount: number;
  afternoonExpected: number;
  afternoonPresent: number;
  afternoonAbsent: number;
  afternoonAttendanceRate: number;
}

export interface MonthlyCombinedGradeStat {
  grade: number;
  gradeLabel: string;
  totalClasses: number;
  totalStudents: number;
  morningExpected: number;
  morningPresent: number;
  morningAttendanceRate: number;
  afternoonExpected: number;
  afternoonPresent: number;
  afternoonAttendanceRate: number;
  expectedSessions: number;
  presentSessions: number;
  absentSessions: number;
  attendanceRate: number;
  absentRate: number;
}

export interface MonthOverMonthComparison {
  currentMonthLabel: string;
  previousMonthLabel: string;
  currentAbsent: number;
  previousAbsent: number;
  absentDiff: number;
  currentRate: number;
  previousRate: number;
  rateDiff: number;
}

export interface MonthlyAttendanceSummary {
  year: number;
  month: number;
  monthLabel: string;
  session: 'MORNING' | 'AFTERNOON';
  schoolDaysCount: number;
  totalExpectedSessions: number;
  totalPresentSessions: number;
  totalAbsentSessions: number;
  totalExcusedSessions: number;
  totalUnexcusedSessions: number;
  totalLateCount: number;
  totalEarlyLeaveCount: number;
  boardingExpected: number;
  boardingPresent: number;
  boardingAbsent: number;
  boardingRate: number;
  attendanceRate: number;
  absentRate: number;
  excusedRate: number;
  unexcusedRate: number;
  lateRate: number;
  studentsWithAbsenceCount: number;
  classStats: MonthlyClassStat[];
  frequentAbsentStudents: FrequentAbsentStudent[];
  comparisonWithPreviousMonth: MonthOverMonthComparison | null;
}

export interface MonthlyCombinedSummary {
  year: number;
  month: number;
  monthLabel: string;
  morningScheduledDaysCount: number;
  afternoonScheduledDaysCount: number;
  totalScheduledSessionsCount: number;
  totalRecordedSessionsCount: number;
  morningSummary: MonthlyAttendanceSummary;
  afternoonSummary: MonthlyAttendanceSummary;
  morningAttendanceRate: number;
  afternoonAttendanceRate: number;
  combinedAttendanceRate: number;
  attendanceRate: number;
  absentRate: number;
  excusedRate: number;
  unexcusedRate: number;
  lateRate: number;
  totalExpectedSessions: number;
  totalPresentSessions: number;
  totalAbsentSessions: number;
  totalExcusedSessions: number;
  totalUnexcusedSessions: number;
  totalLateCount: number;
  totalEarlyLeaveCount: number;
  boardingExpected: number;
  boardingPresent: number;
  boardingAbsent: number;
  boardingRate: number;
  studentsWithAbsenceCount: number;
  gradeStats: MonthlyCombinedGradeStat[];
  classStats: MonthlyCombinedClassStat[];
  frequentAbsentStudents: FrequentAbsentStudent[];
  comparisonWithPreviousMonth: MonthOverMonthComparison | null;
  sessionLedger: SessionAttendanceRateRecord[];
}

class MonthlyReportService {
  /**
   * Helper to format YYYY-MM
   */
  public getMonthKey(year: number, month: number): string {
    return `${year}-${String(month).padStart(2, '0')}`;
  }

  /**
   * Calculate Monthly Attendance for a specific session (MORNING or AFTERNOON)
   */
  public getMonthlyAttendance(
    year: number,
    month: number,
    threshold: number = 3,
    gradeFilter?: number,
    classFilter?: string,
    session: SessionType = 'MORNING'
  ): MonthlyAttendanceSummary {
    const normSession = normalizeSession(session);
    const settings = storageService.getSettings();
    const monthPrefix = `${year}-${String(month).padStart(2, '0')}`;
    const classes = storageService.getClasses().filter(c => c.isActive);
    const allStudents = storageService.getStudents().filter(s => s.status === 'active');

    // Get all approved reports in this month
    const reportsInMonth = filterApprovedReports(
      storageService.getReports().filter(
        r => r.date.startsWith(monthPrefix) && normalizeSession(r.session) === normSession
      )
    );

    // Scheduled sessions in this month specifically for normSession (Morning T2-T6, Afternoon T2-T3)
    const daysInMonth = new Date(year, month, 0).getDate();
    let schoolDaysCount = 0;
    for (let day = 1; day <= daysInMonth; day++) {
      const dt = `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
      if (isSchoolSession(dt, normSession, settings)) {
        schoolDaysCount++;
      }
    }

    let filteredClasses = classes;
    if (gradeFilter) {
      filteredClasses = filteredClasses.filter(c => c.grade === gradeFilter);
    }
    if (classFilter && classFilter !== 'ALL') {
      filteredClasses = filteredClasses.filter(c => c.id === classFilter || c.name === classFilter);
    }

    let totalExpectedSessions = 0;
    let totalPresentSessions = 0;
    let totalAbsentSessions = 0;
    let totalExcusedSessions = 0;
    let totalUnexcusedSessions = 0;
    let totalLateCount = 0;
    let totalEarlyLeaveCount = 0;

    const classStats: MonthlyClassStat[] = filteredClasses.map(cls => {
      const clsReports = reportsInMonth.filter(r => r.classId === cls.id);
      let clsExpected = 0;
      let clsPresent = 0;
      let clsAbsent = 0;
      let clsExcused = 0;
      let clsUnexcused = 0;
      let clsLate = 0;
      let clsEarly = 0;
      let clsBoardingExp = 0;
      let clsBoardingPres = 0;
      let clsBoardingAbs = 0;

      clsReports.forEach(r => {
        clsExpected += r.totalStudents;
        clsPresent += r.presentCount;
        clsAbsent += r.absentCount;
        clsExcused += r.excusedAbsentCount ?? r.absentExcusedCount ?? 0;
        clsUnexcused += r.unexcusedAbsentCount ?? r.absentUnexcusedCount ?? 0;
        clsLate += r.lateCount || 0;
        clsEarly += r.earlyLeaveCount || 0;
        clsBoardingExp += r.boardingTotal;
        clsBoardingPres += r.boardingPresent;
        clsBoardingAbs += r.boardingAbsent;
      });

      totalExpectedSessions += clsExpected;
      totalPresentSessions += clsPresent;
      totalAbsentSessions += clsAbsent;
      totalExcusedSessions += clsExcused;
      totalUnexcusedSessions += clsUnexcused;
      totalLateCount += clsLate;
      totalEarlyLeaveCount += clsEarly;

      const clsRate = calculateAttendanceRate(clsExpected, clsPresent);
      const clsAbsentRate = calculatePercentage(clsAbsent, clsExpected);
      const clsExcusedRate = calculatePercentage(clsExcused, clsExpected);
      const clsUnexcusedRate = calculatePercentage(clsUnexcused, clsExpected);
      const clsLateRate = calculatePercentage(clsLate, clsExpected);
      const clsBoardingRate = calculatePercentage(clsBoardingPres, clsBoardingExp);
      const clsStudents = allStudents.filter(s => s.classId === cls.id || s.className === cls.name);

      return {
        classId: cls.id,
        className: cls.name,
        grade: cls.grade,
        teacherName: cls.teacherName || 'Chưa phân công',
        totalStudents: clsStudents.length,
        schoolDaysCount: clsReports.length,
        expectedSessions: clsExpected,
        presentSessions: clsPresent,
        absentSessions: clsAbsent,
        excusedSessions: clsExcused,
        unexcusedSessions: clsUnexcused,
        lateCount: clsLate,
        earlyLeaveCount: clsEarly,
        boardingExpected: clsBoardingExp,
        boardingPresent: clsBoardingPres,
        boardingAbsent: clsBoardingAbs,
        attendanceRate: clsRate,
        absentRate: clsAbsentRate,
        excusedRate: clsExcusedRate,
        unexcusedRate: clsUnexcusedRate,
        lateRate: clsLateRate,
        boardingRate: clsBoardingRate,
      };
    });

    // Track frequent absent students
    const studentAbsenceMap = new Map<string, {
      studentId: string;
      studentName: string;
      studentCode: string;
      className: string;
      grade: number;
      boardingType: string;
      excusedCount: number;
      unexcusedCount: number;
      lateCount: number;
      totalAbsent: number;
      lastAbsentDate: string;
      lastReason?: string;
    }>();

    reportsInMonth.forEach(r => {
      (r.records || []).forEach(rec => {
        const st = String(rec.status).toUpperCase();
        const isAbsentExcused = st === 'ABSENT_EXCUSED' || (st === 'OTHER' && rec.absenceType === 'excused');
        const isAbsentUnexcused = st === 'ABSENT_UNEXCUSED' || st === 'FULL_DAY_ABSENCE' || (st === 'OTHER' && rec.absenceType === 'unexcused');
        const isLate = st === 'LATE';

        if (isAbsentExcused || isAbsentUnexcused || isLate) {
          const prev = studentAbsenceMap.get(rec.studentId) || {
            studentId: rec.studentId,
            studentName: rec.studentName,
            studentCode: rec.studentCode || '',
            className: rec.className,
            grade: rec.grade,
            boardingType: rec.boardingType === 'BOARDING' ? 'Bán trú' : 'Ngoại trú',
            excusedCount: 0,
            unexcusedCount: 0,
            lateCount: 0,
            totalAbsent: 0,
            lastAbsentDate: rec.date,
            lastReason: rec.reason,
          };

          if (isAbsentExcused) {
            prev.excusedCount++;
            prev.totalAbsent++;
          }
          if (isAbsentUnexcused) {
            prev.unexcusedCount++;
            prev.totalAbsent++;
          }
          if (isLate) {
            prev.lateCount++;
          }

          if (rec.date >= prev.lastAbsentDate) {
            prev.lastAbsentDate = rec.date;
            if (rec.reason) prev.lastReason = rec.reason;
          }

          studentAbsenceMap.set(rec.studentId, prev);
        }
      });
    });

    const studentsWithAbsenceCount = Array.from(studentAbsenceMap.values()).filter(s => s.totalAbsent > 0).length;

    // Filter by threshold (e.g. >= 3, >= 5, >= 10)
    let frequentAbsentStudents = Array.from(studentAbsenceMap.values())
      .filter(s => s.totalAbsent >= threshold)
      .sort((a, b) => b.totalAbsent - a.totalAbsent);

    if (gradeFilter) {
      frequentAbsentStudents = frequentAbsentStudents.filter(s => s.grade === gradeFilter);
    }
    if (classFilter && classFilter !== 'ALL') {
      frequentAbsentStudents = frequentAbsentStudents.filter(s => s.className === classFilter);
    }

    const overallRate = calculateAttendanceRate(totalExpectedSessions, totalPresentSessions);
    const overallAbsentRate = calculatePercentage(totalAbsentSessions, totalExpectedSessions);
    const overallExcusedRate = calculatePercentage(totalExcusedSessions, totalExpectedSessions);
    const overallUnexcusedRate = calculatePercentage(totalUnexcusedSessions, totalExpectedSessions);
    const overallLateRate = calculatePercentage(totalLateCount, totalExpectedSessions);
    const boardingExpected = classStats.reduce((sum, c) => sum + c.boardingExpected, 0);
    const boardingPresent = classStats.reduce((sum, c) => sum + c.boardingPresent, 0);
    const boardingAbsent = classStats.reduce((sum, c) => sum + c.boardingAbsent, 0);
    const boardingRate = calculatePercentage(boardingPresent, boardingExpected);

    // Month-over-month comparison
    let comparisonWithPreviousMonth: MonthOverMonthComparison | null = null;
    const prevMonth = month === 1 ? 12 : month - 1;
    const prevYear = month === 1 ? year - 1 : year;
    const prevMonthPrefix = `${prevYear}-${String(prevMonth).padStart(2, '0')}`;
    const prevReports = filterApprovedReports(
      storageService.getReports().filter(
        r => r.date.startsWith(prevMonthPrefix) && normalizeSession(r.session) === normSession
      )
    );

    if (prevReports.length > 0) {
      let prevExp = 0;
      let prevPres = 0;
      let prevAbs = 0;
      prevReports.forEach(r => {
        prevExp += r.totalStudents;
        prevPres += r.presentCount;
        prevAbs += r.absentCount;
      });
      const prevRate = calculateAttendanceRate(prevExp, prevPres);
      comparisonWithPreviousMonth = {
        currentMonthLabel: `Tháng ${month}/${year}`,
        previousMonthLabel: `Tháng ${prevMonth}/${prevYear}`,
        currentAbsent: totalAbsentSessions,
        previousAbsent: prevAbs,
        absentDiff: totalAbsentSessions - prevAbs,
        currentRate: overallRate,
        previousRate: prevRate,
        rateDiff: Math.round((overallRate - prevRate) * 10) / 10,
      };
    }

    return {
      year,
      month,
      monthLabel: `Tháng ${month}/${year}`,
      session: normSession,
      schoolDaysCount,
      totalExpectedSessions,
      totalPresentSessions,
      totalAbsentSessions,
      totalExcusedSessions,
      totalUnexcusedSessions,
      totalLateCount,
      totalEarlyLeaveCount,
      boardingExpected,
      boardingPresent,
      boardingAbsent,
      boardingRate,
      attendanceRate: overallRate,
      absentRate: overallAbsentRate,
      excusedRate: overallExcusedRate,
      unexcusedRate: overallUnexcusedRate,
      lateRate: overallLateRate,
      studentsWithAbsenceCount,
      classStats,
      frequentAbsentStudents,
      comparisonWithPreviousMonth,
    };
  }

  /**
   * Tính tổng hợp TỈ LỆ CHUYÊN CẦN CẢ THÁNG (kết hợp riêng Buổi Sáng T2-T6 và Buổi Chiều T2-T3)
   */
  public getMonthlyCombinedAttendance(
    year: number,
    month: number,
    threshold: number = 3,
    gradeFilter?: number,
    classFilter?: string
  ): MonthlyCombinedSummary {
    const morningSummary = this.getMonthlyAttendance(year, month, threshold, gradeFilter, classFilter, 'MORNING');
    const afternoonSummary = this.getMonthlyAttendance(year, month, threshold, gradeFilter, classFilter, 'AFTERNOON');

    const monthPrefix = `${year}-${String(month).padStart(2, '0')}`;
    const allReportsInMonth = filterApprovedReports(
      storageService.getReports().filter(r => r.date.startsWith(monthPrefix))
    );

    const morningClassMap = new Map<string, MonthlyClassStat>();
    morningSummary.classStats.forEach(c => morningClassMap.set(c.classId, c));
    const afternoonClassMap = new Map<string, MonthlyClassStat>();
    afternoonSummary.classStats.forEach(c => afternoonClassMap.set(c.classId, c));

    const classStats: MonthlyCombinedClassStat[] = morningSummary.classStats.map(mc => {
      const ac = afternoonClassMap.get(mc.classId);
      const aExp = ac?.expectedSessions || 0;
      const aPres = ac?.presentSessions || 0;
      const aAbs = ac?.absentSessions || 0;
      const aExc = ac?.excusedSessions || 0;
      const aUnexc = ac?.unexcusedSessions || 0;
      const aLate = ac?.lateCount || 0;
      const aEarly = ac?.earlyLeaveCount || 0;
      const aBExp = ac?.boardingExpected || 0;
      const aBPres = ac?.boardingPresent || 0;
      const aBAbs = ac?.boardingAbsent || 0;

      const combExp = mc.expectedSessions + aExp;
      const combPres = mc.presentSessions + aPres;
      const combAbs = mc.absentSessions + aAbs;
      const combExc = mc.excusedSessions + aExc;
      const combUnexc = mc.unexcusedSessions + aUnexc;
      const combLate = mc.lateCount + aLate;
      const combEarly = mc.earlyLeaveCount + aEarly;
      const combBExp = mc.boardingExpected + aBExp;
      const combBPres = mc.boardingPresent + aBPres;
      const combBAbs = mc.boardingAbsent + aBAbs;

      return {
        classId: mc.classId,
        className: mc.className,
        grade: mc.grade,
        teacherName: mc.teacherName,
        totalStudents: mc.totalStudents,
        schoolDaysCount: mc.schoolDaysCount + (ac?.schoolDaysCount || 0),
        morningSchoolDaysCount: mc.schoolDaysCount,
        morningExpected: mc.expectedSessions,
        morningPresent: mc.presentSessions,
        morningAbsent: mc.absentSessions,
        morningAttendanceRate: mc.attendanceRate,
        afternoonSchoolDaysCount: ac?.schoolDaysCount || 0,
        afternoonExpected: aExp,
        afternoonPresent: aPres,
        afternoonAbsent: aAbs,
        afternoonAttendanceRate: ac?.attendanceRate || 0,
        expectedSessions: combExp,
        presentSessions: combPres,
        absentSessions: combAbs,
        excusedSessions: combExc,
        unexcusedSessions: combUnexc,
        lateCount: combLate,
        earlyLeaveCount: combEarly,
        boardingExpected: combBExp,
        boardingPresent: combBPres,
        boardingAbsent: combBAbs,
        attendanceRate: calculateAttendanceRate(combExp, combPres),
        absentRate: calculatePercentage(combAbs, combExp),
        excusedRate: calculatePercentage(combExc, combExp),
        unexcusedRate: calculatePercentage(combUnexc, combExp),
        lateRate: calculatePercentage(combLate, combExp),
        boardingRate: calculatePercentage(combBPres, combBExp),
      };
    });

    const gradeNumbers = gradeFilter ? [gradeFilter] : [6, 7, 8, 9];
    const gradeStats: MonthlyCombinedGradeStat[] = gradeNumbers.map(g => {
      const gClasses = classStats.filter(c => c.grade === g);
      const mExp = gClasses.reduce((s, c) => s + c.morningExpected, 0);
      const mPres = gClasses.reduce((s, c) => s + c.morningPresent, 0);
      const aExp = gClasses.reduce((s, c) => s + c.afternoonExpected, 0);
      const aPres = gClasses.reduce((s, c) => s + c.afternoonPresent, 0);
      const totExp = mExp + aExp;
      const totPres = mPres + aPres;
      const totAbs = gClasses.reduce((s, c) => s + c.absentSessions, 0);

      return {
        grade: g,
        gradeLabel: `Khối ${g}`,
        totalClasses: gClasses.length,
        totalStudents: gClasses.reduce((s, c) => s + c.totalStudents, 0),
        morningExpected: mExp,
        morningPresent: mPres,
        morningAttendanceRate: calculateAttendanceRate(mExp, mPres),
        afternoonExpected: aExp,
        afternoonPresent: aPres,
        afternoonAttendanceRate: calculateAttendanceRate(aExp, aPres),
        expectedSessions: totExp,
        presentSessions: totPres,
        absentSessions: totAbs,
        attendanceRate: calculateAttendanceRate(totExp, totPres),
        absentRate: calculatePercentage(totAbs, totExp),
      };
    });

    // Aggregate frequent absent students across BOTH morning & afternoon sessions
    const studentAbsenceMap = new Map<string, FrequentAbsentStudent>();
    allReportsInMonth.forEach(r => {
      (r.records || []).forEach(rec => {
        const st = String(rec.status).toUpperCase();
        const isAbsentExcused = st === 'ABSENT_EXCUSED' || (st === 'OTHER' && rec.absenceType === 'excused');
        const isAbsentUnexcused =
          st === 'ABSENT_UNEXCUSED' ||
          st === 'FULL_DAY_ABSENCE' ||
          (st === 'OTHER' && rec.absenceType === 'unexcused');
        const isLate = st === 'LATE';

        if (isAbsentExcused || isAbsentUnexcused || isLate) {
          const prev = studentAbsenceMap.get(rec.studentId) || {
            studentId: rec.studentId,
            studentName: rec.studentName,
            studentCode: rec.studentCode || '',
            className: rec.className,
            grade: rec.grade,
            boardingType: rec.boardingType === 'BOARDING' ? 'Bán trú' : 'Ngoại trú',
            excusedCount: 0,
            unexcusedCount: 0,
            lateCount: 0,
            totalAbsent: 0,
            lastAbsentDate: rec.date,
            lastReason: rec.reason,
          };
          if (isAbsentExcused) {
            prev.excusedCount++;
            prev.totalAbsent++;
          }
          if (isAbsentUnexcused) {
            prev.unexcusedCount++;
            prev.totalAbsent++;
          }
          if (isLate) {
            prev.lateCount++;
          }
          if (rec.date >= prev.lastAbsentDate) {
            prev.lastAbsentDate = rec.date;
            if (rec.reason) prev.lastReason = rec.reason;
          }
          studentAbsenceMap.set(rec.studentId, prev);
        }
      });
    });

    const studentsWithAbsenceCount = Array.from(studentAbsenceMap.values()).filter(s => s.totalAbsent > 0).length;
    let frequentAbsentStudents = Array.from(studentAbsenceMap.values())
      .filter(s => s.totalAbsent >= threshold)
      .sort((a, b) => b.totalAbsent - a.totalAbsent);
    if (gradeFilter) {
      frequentAbsentStudents = frequentAbsentStudents.filter(s => s.grade === gradeFilter);
    }
    if (classFilter && classFilter !== 'ALL') {
      frequentAbsentStudents = frequentAbsentStudents.filter(s => s.className === classFilter);
    }

    const totalExpectedSessions = morningSummary.totalExpectedSessions + afternoonSummary.totalExpectedSessions;
    const totalPresentSessions = morningSummary.totalPresentSessions + afternoonSummary.totalPresentSessions;
    const totalAbsentSessions = morningSummary.totalAbsentSessions + afternoonSummary.totalAbsentSessions;
    const totalExcusedSessions = morningSummary.totalExcusedSessions + afternoonSummary.totalExcusedSessions;
    const totalUnexcusedSessions = morningSummary.totalUnexcusedSessions + afternoonSummary.totalUnexcusedSessions;
    const totalLateCount = morningSummary.totalLateCount + afternoonSummary.totalLateCount;
    const totalEarlyLeaveCount = morningSummary.totalEarlyLeaveCount + afternoonSummary.totalEarlyLeaveCount;
    const boardingExpected = morningSummary.boardingExpected + afternoonSummary.boardingExpected;
    const boardingPresent = morningSummary.boardingPresent + afternoonSummary.boardingPresent;
    const boardingAbsent = morningSummary.boardingAbsent + afternoonSummary.boardingAbsent;

    const combinedAttendanceRate = calculateAttendanceRate(totalExpectedSessions, totalPresentSessions);
    const absentRate = calculatePercentage(totalAbsentSessions, totalExpectedSessions);
    const excusedRate = calculatePercentage(totalExcusedSessions, totalExpectedSessions);
    const unexcusedRate = calculatePercentage(totalUnexcusedSessions, totalExpectedSessions);
    const lateRate = calculatePercentage(totalLateCount, totalExpectedSessions);
    const boardingRate = calculatePercentage(boardingPresent, boardingExpected);

    // Month-over-month combined comparison
    let comparisonWithPreviousMonth: MonthOverMonthComparison | null = null;
    const prevMonth = month === 1 ? 12 : month - 1;
    const prevYear = month === 1 ? year - 1 : year;
    const prevPrefix = `${prevYear}-${String(prevMonth).padStart(2, '0')}`;
    const prevReports = filterApprovedReports(
      storageService.getReports().filter(r => r.date.startsWith(prevPrefix))
    );
    if (prevReports.length > 0) {
      let prevExp = 0;
      let prevPres = 0;
      let prevAbs = 0;
      prevReports.forEach(r => {
        prevExp += r.totalStudents;
        prevPres += r.presentCount;
        prevAbs += r.absentCount;
      });
      const prevRate = calculateAttendanceRate(prevExp, prevPres);
      comparisonWithPreviousMonth = {
        currentMonthLabel: `Tháng ${month}/${year}`,
        previousMonthLabel: `Tháng ${prevMonth}/${prevYear}`,
        currentAbsent: totalAbsentSessions,
        previousAbsent: prevAbs,
        absentDiff: totalAbsentSessions - prevAbs,
        currentRate: combinedAttendanceRate,
        previousRate: prevRate,
        rateDiff: Math.round((combinedAttendanceRate - prevRate) * 10) / 10,
      };
    }

    const sessionLedger = sessionAttendanceRateService.getSessionRates({
      year,
      month,
    });
    const recordedSessionsSet = new Set(allReportsInMonth.map(r => `${r.date}_${normalizeSession(r.session)}`));

    return {
      year,
      month,
      monthLabel: `Tháng ${month}/${year}`,
      morningScheduledDaysCount: morningSummary.schoolDaysCount,
      afternoonScheduledDaysCount: afternoonSummary.schoolDaysCount,
      totalScheduledSessionsCount: morningSummary.schoolDaysCount + afternoonSummary.schoolDaysCount,
      totalRecordedSessionsCount: recordedSessionsSet.size,
      morningSummary,
      afternoonSummary,
      morningAttendanceRate: morningSummary.attendanceRate,
      afternoonAttendanceRate: afternoonSummary.attendanceRate,
      combinedAttendanceRate,
      attendanceRate: combinedAttendanceRate,
      absentRate,
      excusedRate,
      unexcusedRate,
      lateRate,
      totalExpectedSessions,
      totalPresentSessions,
      totalAbsentSessions,
      totalExcusedSessions,
      totalUnexcusedSessions,
      totalLateCount,
      totalEarlyLeaveCount,
      boardingExpected,
      boardingPresent,
      boardingAbsent,
      boardingRate,
      studentsWithAbsenceCount,
      gradeStats,
      classStats,
      frequentAbsentStudents,
      comparisonWithPreviousMonth,
      sessionLedger,
    };
  }
}

export const monthlyReportService = new MonthlyReportService();
