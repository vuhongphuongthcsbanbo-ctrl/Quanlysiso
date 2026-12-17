import {
  User,
  SchoolClass,
  Student,
  AttendanceReport,
  AttendanceRecord,
  SchoolDailyReport,
  SavedPeriodReport,
  SavedReportPeriodType,
  SchoolSettings,
  AuditLog,
  BoardingType,
  ReportStatus,
  SessionType,
  SessionAttendanceRateRecord,
  normalizeSession,
  normalizePeriodSession,
  getSessionDisplayName,
} from '../types';
import {
  DEFAULT_SETTINGS,
  INITIAL_USERS,
  INITIAL_CLASSES,
  OFFICIAL_TEACHERS,
  INITIAL_STUDENTS,
  generateInitialReports,
  INITIAL_AUDIT_LOGS,
} from '../config/constants';
import { getTodayDateString } from '../utils/formatters';
import {
  getVietnamDateString,
  getVietnamTimeString,
  normalizeClassKey,
  parseReportTimestamp,
} from '../utils/vietnamTime';
import { notificationService } from './notificationService';
import { supabaseService } from './supabaseService';

export const STORAGE_KEYS = {
  USERS: 'thcs_banbo_v2_users',
  TEACHERS: 'thcs_banbo_v2_teachers',
  TEACHER_ASSIGNMENTS: 'thcs_banbo_v2_teacher_assignments',
  CLASSES: 'thcs_banbo_v2_classes',
  STUDENTS: 'thcs_banbo_v2_students',
  REPORTS: 'thcs_banbo_v2_reports',
  DAILY_OFFICIAL_REPORTS: 'thcs_banbo_v2_daily_official',
  PERIOD_REPORTS: 'thcs_banbo_v2_period_reports',
  SETTINGS: 'thcs_banbo_v2_settings',
  LOGS: 'thcs_banbo_v2_audit_logs',
  CURRENT_USER: 'thcs_banbo_v2_auth_user',
  LAST_BACKUP: 'thcs_banbo_v2_last_backup',
  NOTIFICATIONS: 'thcs_banbo_v2_notifications',
  REMINDER_LOGS: 'thcs_banbo_v2_reminder_logs',
  SCHOOL_CALENDAR: 'thcs_banbo_v2_school_calendar',
  SESSION_RATES: 'thcs_banbo_v2_session_rates',
};

// Danh sách các học sinh đã xóa khỏi hệ thống (Bùi Thị Diệp Thanh 7A1, Lò Diệp Hân 7A1, Bùi Văn Kiệt 9A2)
export const PERMANENTLY_DELETED_STUDENT_IDS = new Set([
  'stu_real_1792586757001_226_u47odx', // Bùi Thị Diệp Thanh (7A1, HS-7A1-25)
  'stu_real_1792586757001_209_zscz8x', // Lò Diệp Hân (7A1, HS-7A1-08)
  'stu_real_1792586757011_625_y1av9x', // Bùi Văn Kiệt (9A2, HS-9A2-11)
]);

export function isBlacklistedStudent(item: any): boolean {
  if (!item) return false;

  const id = item.id || item.studentId || '';
  if (id && PERMANENTLY_DELETED_STUDENT_IDS.has(id)) return true;

  try {
    if (typeof localStorage !== 'undefined') {
      const deletedRaw = localStorage.getItem('thcs_banbo_deleted_student_ids');
      if (deletedRaw) {
        const customDeleted: string[] = JSON.parse(deletedRaw);
        if (id && customDeleted.includes(id)) return true;
      }
    }
  } catch {
    // ignore
  }

  const rawName = (item.fullName || item.studentName || item.name || '').trim().toLowerCase();
  const code = (item.code || item.studentCode || '').trim().toUpperCase();
  const cls = (item.className || item.classId || '').trim().toUpperCase().replace(/^CLS_/, '');

  // 1. Bùi Thị Diệp Thanh (Lớp 7A1, HS-7A1-25)
  if (
    rawName === 'bùi thị diệp thanh' ||
    rawName === 'bui thi diep thanh' ||
    (cls === '7A1' && (code === 'HS-7A1-25' || rawName.includes('diệp thanh') || rawName.includes('diep thanh')))
  ) {
    return true;
  }

  // 2. Lò Diệp Hân (Lớp 7A1, HS-7A1-08)
  if (
    rawName === 'lò diệp hân' ||
    rawName === 'lo diep han' ||
    (cls === '7A1' && (code === 'HS-7A1-08' || rawName.includes('diệp hân') || rawName.includes('diep han')))
  ) {
    return true;
  }

  // 3. Bùi Văn Kiệt (Lớp 9A2, HS-9A2-11)
  if (
    rawName === 'bùi văn kiệt' ||
    rawName === 'bui van kiet' ||
    (cls === '9A2' && (code === 'HS-9A2-11' || rawName.includes('văn kiệt') || rawName.includes('van kiet')))
  ) {
    return true;
  }

  return false;
}

export function isCompactablePresentRecord(rec: any): boolean {
  if (!rec) return true;
  const st = String(rec.status || 'PRESENT').toUpperCase();
  return (
    st === 'PRESENT' &&
    !rec.reason &&
    !rec.reasonDetail &&
    !rec.note &&
    !rec.absenceType
  );
}

export function compactRecordsForStorage(records?: AttendanceRecord[]): AttendanceRecord[] {
  if (!Array.isArray(records) || records.length === 0) return [];
  return records.filter(rec => rec && !isCompactablePresentRecord(rec));
}

export function compactReportForStorage(report: AttendanceReport): AttendanceReport {
  return {
    ...report,
    records: compactRecordsForStorage(report.records),
  };
}

export function cleanupLegacyAndTempStorage(aggressive: boolean = false): void {
  if (typeof localStorage === 'undefined') return;
  try {
    // 1. Xóa bản backup migration cũ (dư thừa toàn bộ báo cáo)
    localStorage.removeItem('thcs_banbo_backup_before_session_migration');

    // 2. Xóa các bản sao lưu trùng lặp legacy nếu key v2 chính đã có
    if (localStorage.getItem(STORAGE_KEYS.STUDENTS)) {
      localStorage.removeItem('thcs_banbo_students');
    }
    if (localStorage.getItem(STORAGE_KEYS.TEACHERS)) {
      localStorage.removeItem('thcs_banbo_teachers');
    }
    if (localStorage.getItem(STORAGE_KEYS.CLASSES)) {
      localStorage.removeItem('thcs_banbo_classes');
    }

    // 3. Dọn dẹp bản nháp cũ
    const todayStr = getVietnamDateString();
    const draftKeys: string[] = [];
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k && k.startsWith('thcs_banbo_attendance_draft_')) {
        draftKeys.push(k);
      }
    }
    for (const dk of draftKeys) {
      if (aggressive || !dk.includes(`_${todayStr}_`)) {
        localStorage.removeItem(dk);
      }
    }

    if (aggressive) {
      // 4. Nén toàn bộ báo cáo đang lưu trong localStorage
      try {
        const rawReps = localStorage.getItem(STORAGE_KEYS.REPORTS);
        if (rawReps) {
          const reps: AttendanceReport[] = JSON.parse(rawReps);
          if (Array.isArray(reps)) {
            const compacted = reps.map(compactReportForStorage);
            localStorage.setItem(STORAGE_KEYS.REPORTS, JSON.stringify(compacted));
          }
        }
      } catch {
        // ignore
      }

      // 5. Thu gọn audit logs & notifications
      try {
        const rawLogs = localStorage.getItem(STORAGE_KEYS.LOGS);
        if (rawLogs) {
          const logs = JSON.parse(rawLogs);
          if (Array.isArray(logs) && logs.length > 100) {
            localStorage.setItem(STORAGE_KEYS.LOGS, JSON.stringify(logs.slice(0, 100)));
          }
        }
      } catch {
        // ignore
      }
      try {
        const rawNotifs = localStorage.getItem(STORAGE_KEYS.NOTIFICATIONS);
        if (rawNotifs) {
          const notifs = JSON.parse(rawNotifs);
          if (Array.isArray(notifs) && notifs.length > 100) {
            localStorage.setItem(STORAGE_KEYS.NOTIFICATIONS, JSON.stringify(notifs.slice(0, 100)));
          }
        }
      } catch {
        // ignore
      }
    }
  } catch {
    // ignore cleanup failures
  }
}

export function safeLocalStorageSet(key: string, value: string): boolean {
  if (typeof localStorage === 'undefined') return false;
  try {
    localStorage.setItem(key, value);
    return true;
  } catch (err) {
    cleanupLegacyAndTempStorage(true);
    try {
      localStorage.setItem(key, value);
      return true;
    } catch {
      if (key === STORAGE_KEYS.REPORTS) {
        try {
          const parsed: AttendanceReport[] = JSON.parse(value);
          if (Array.isArray(parsed) && parsed.length > 15) {
            const sorted = [...parsed]
              .map(compactReportForStorage)
              .sort((a, b) => (b.date || '').localeCompare(a.date || ''));
            for (const limit of [120, 60, 30, 15]) {
              if (sorted.length <= limit && limit !== 15) continue;
              try {
                localStorage.setItem(key, JSON.stringify(sorted.slice(0, limit)));
                return true;
              } catch {
                // continue shrinking
              }
            }
          }
        } catch {
          // ignore
        }
      }
      console.warn(`[Storage] Không thể ghi key ${key} vào localStorage do hết dung lượng:`, err);
      return false;
    }
  }
}

let sharedReportsCache: AttendanceReport[] | null = null;

export function setSharedReportsCache(reports: AttendanceReport[] | null) {
  sharedReportsCache = reports ? reports.map(compactReportForStorage) : null;
}

class StorageService {
  private initialized = false;
  private onAttendanceChangedHook?: (date: string, session: SessionType, actorName?: string) => void;

  public registerAttendanceAutoSaveHook(
    fn: (date: string, session: SessionType, actorName?: string) => void
  ) {
    this.onAttendanceChangedHook = fn;
  }

  private triggerAttendanceAutoSave(date: string, session: SessionType, actorName?: string) {
    if (!this.onAttendanceChangedHook) return;
    try {
      this.onAttendanceChangedHook(date, session, actorName);
    } catch {
      // ignore
    }
  }

  constructor() {
    this.init();
  }

  public init() {
    if (this.initialized) return;
    this.initialized = true;

    // Dọn dẹp các khóa backup/nháp/trùng lặp cũ ngay đầu khởi tạo để tránh đầy Quota trên trình duyệt giáo viên
    cleanupLegacyAndTempStorage(false);

    if (!localStorage.getItem(STORAGE_KEYS.USERS)) {
      safeLocalStorageSet(STORAGE_KEYS.USERS, JSON.stringify(INITIAL_USERS));
    }

    // Tự động xóa sạch toàn bộ dữ liệu giáo viên chủ nhiệm demo
    const purgedDemoGvcn = localStorage.getItem('thcs_banbo_purged_all_demo_gvcn_v2026_complete_sync');
    if (!purgedDemoGvcn) {
      this.clearAllDemoHeadTeachersData();
      safeLocalStorageSet('thcs_banbo_purged_all_demo_gvcn_v2026_complete_sync', 'true');
    }

    // Tự động xóa sạch toàn bộ dữ liệu học sinh demo
    const purgedDemoStudents = localStorage.getItem('thcs_banbo_purged_all_demo_students_v2026_final');
    if (!purgedDemoStudents) {
      this.clearAllDemoStudents();
      safeLocalStorageSet('thcs_banbo_purged_all_demo_students_v2026_final', 'true');
    }

    // Luôn đảm bảo bộ 3 tài khoản Quản trị & Ban Giám hiệu chính thức có mặt và ở trạng thái kích hoạt (ACTIVE):
    // 1. Thầy Hoàng Xuân Nhật - Hiệu trưởng
    // 2. Cô Phạm Ngọc Thúy - Tổng Phụ trách Đội
    // 3. Thầy/Cô Vũ Hồng Phương - Quản trị viên
    try {
      const rawUsers = localStorage.getItem(STORAGE_KEYS.USERS);
      let usersList: User[] = rawUsers ? JSON.parse(rawUsers) : [];

      // Xóa hoàn toàn mọi tài khoản Hoàng Xuân Nhật với vai trò giáo viên / GVCN hoặc trùng lặp (chỉ giữ duy nhất 1 tài khoản Hiệu trưởng)
      usersList = usersList.filter(u => {
        const isNhat = (u.name || '').includes('Hoàng Xuân Nhật') || (u.fullName || '').includes('Hoàng Xuân Nhật');
        if (isNhat) {
          const r = u.role as string;
          if (
            u.id !== 'user_bgh' &&
            (r === 'teacher_gvcn' ||
             r === 'HEAD_TEACHER' ||
             r === 'teacher' ||
             r === 'TEACHER' ||
             r !== 'principal' ||
             (u.title || '').toLowerCase().includes('giáo viên') ||
             (u.title || '').toLowerCase().includes('gvcn') ||
             u.assignedClassName)
          ) {
            return false;
          }
        }
        return true;
      });

      // 1. Thầy Hoàng Xuân Nhật - Hiệu trưởng (Chỉ giữ duy nhất 1 tài khoản Ban Giám hiệu chính thức)
      let bghUser = usersList.find(u => u.id === 'user_bgh');
      if (bghUser) {
        bghUser.name = 'Hoàng Xuân Nhật';
        bghUser.fullName = 'Hoàng Xuân Nhật';
        bghUser.username = 'hoangxuannhat';
        bghUser.email = 'hoangxuannhat@thcsbanbo.edu.vn';
        bghUser.role = 'principal';
        bghUser.title = 'Hiệu trưởng';
        bghUser.accountStatus = 'ACTIVE';
        bghUser.isActive = true;
        bghUser.assignedClassId = undefined;
        bghUser.assignedClassName = undefined;
      } else {
        usersList.push({
          id: 'user_bgh',
          username: 'hoangxuannhat',
          name: 'Hoàng Xuân Nhật',
          fullName: 'Hoàng Xuân Nhật',
          email: 'hoangxuannhat@thcsbanbo.edu.vn',
          role: 'principal',
          phone: '0912 345 678',
          title: 'Hiệu trưởng',
          accountStatus: 'ACTIVE',
          isActive: true,
          createdAt: '2026-08-15',
        });
      }

      // 2. Cô Phạm Ngọc Thúy - Tổng Phụ trách Đội
      let tptUser = usersList.find(u => u.id === 'user_tpt' || u.email.toLowerCase() === 'phamngocthuy@thcsbanbo.edu.vn');
      if (tptUser) {
        tptUser.name = 'Phạm Ngọc Thúy';
        tptUser.fullName = 'Phạm Ngọc Thúy';
        tptUser.username = 'phamngocthuy';
        tptUser.email = 'phamngocthuy@thcsbanbo.edu.vn';
        tptUser.role = 'admin_tpt';
        tptUser.title = 'Tổng Phụ trách Đội';
        tptUser.accountStatus = 'ACTIVE';
        tptUser.isActive = true;
      } else {
        usersList.push({
          id: 'user_tpt',
          username: 'phamngocthuy',
          name: 'Phạm Ngọc Thúy',
          fullName: 'Phạm Ngọc Thúy',
          email: 'phamngocthuy@thcsbanbo.edu.vn',
          role: 'admin_tpt',
          phone: '0989 123 888',
          title: 'Tổng Phụ trách Đội',
          accountStatus: 'ACTIVE',
          isActive: true,
          createdAt: '2026-08-15',
        });
      }

      // 3. Thầy/Cô Vũ Hồng Phương - Quản trị viên
      const vuEmail = 'vuhongphuongthcsbanbo@gmail.com';
      let vuUser = usersList.find(u => u.email.toLowerCase() === vuEmail || u.id === 'user_vuhongphuong');
      if (vuUser) {
        vuUser.name = 'Vũ Hồng Phương';
        vuUser.fullName = 'Vũ Hồng Phương';
        vuUser.username = 'vuhongphuong';
        vuUser.email = vuEmail;
        vuUser.role = 'ADMIN';
        vuUser.title = 'Quản trị viên · THCS Bản Bo';
        vuUser.accountStatus = 'ACTIVE';
        vuUser.isActive = true;
      } else {
        usersList.unshift({
          id: 'user_vuhongphuong',
          username: 'vuhongphuong',
          name: 'Vũ Hồng Phương',
          fullName: 'Vũ Hồng Phương',
          email: vuEmail,
          role: 'ADMIN',
          phone: '0988 567 899',
          title: 'Quản trị viên · THCS Bản Bo',
          accountStatus: 'ACTIVE',
          isActive: true,
          createdAt: '2026-08-15',
        });
      }

      // Đảm bảo bộ 3 tài khoản Quản trị & BGH chính thức và toàn bộ 20 GVCN luôn có mặt và được kích hoạt (ACTIVE)
      for (const initUser of INITIAL_USERS) {
        const existing = usersList.find(
          u => u.id === initUser.id || (u.email && u.email.toLowerCase() === initUser.email.toLowerCase()) || (initUser.assignedClassName && u.assignedClassName && u.assignedClassName.toUpperCase() === initUser.assignedClassName.toUpperCase())
        );
        if (!existing) {
          usersList.push({ ...initUser });
        } else {
          existing.name = initUser.name;
          existing.fullName = initUser.fullName;
          existing.title = initUser.title;
          existing.role = initUser.role;
          existing.accountStatus = 'ACTIVE';
          existing.isActive = true;
          existing.assignedClassId = initUser.assignedClassId || existing.assignedClassId;
          existing.assignedClassName = initUser.assignedClassName || existing.assignedClassName;
          existing.teacherId = initUser.teacherId || existing.teacherId;
          if (!existing.username) existing.username = initUser.username;
          if (!existing.phone) existing.phone = initUser.phone;
          if (!existing.password) existing.password = initUser.password || '12345678';
        }
      }

      safeLocalStorageSet(STORAGE_KEYS.USERS, JSON.stringify(usersList));

      // Cập nhật danh sách giáo viên: duy trì cán bộ BGH/Admin và toàn bộ 20 giáo viên chính thức
      const rawTeachers = localStorage.getItem(STORAGE_KEYS.TEACHERS);
      let tList: any[] = rawTeachers ? JSON.parse(rawTeachers) : [];
      let bghTch = tList.find(t => t.id === 'tch_bgh' || t.role === 'BOARD_OF_MANAGEMENT' || t.email?.includes('hoangxuannhat'));
      if (bghTch) {
        bghTch.fullName = 'Hoàng Xuân Nhật';
        bghTch.email = 'hoangxuannhat@thcsbanbo.edu.vn';
        bghTch.phone = '0912 345 678';
        bghTch.role = 'BOARD_OF_MANAGEMENT';
        bghTch.notes = 'Hiệu trưởng Trường THCS Bản Bo';
        bghTch.accountStatus = 'ACTIVE';
      }
      for (const ot of OFFICIAL_TEACHERS) {
        const existingT = tList.find((t: any) => t.id === ot.id || (t.email && ot.email && t.email.toLowerCase() === ot.email.toLowerCase()) || (t.assignedClassName && ot.assignedClassName && t.assignedClassName.toUpperCase() === ot.assignedClassName.toUpperCase()));
        if (!existingT) {
          tList.push({ ...ot, accountStatus: 'ACTIVE', employmentStatus: 'ACTIVE' });
        } else {
          existingT.fullName = ot.fullName;
          existingT.email = ot.email;
          existingT.phone = ot.phone;
          existingT.role = ot.role;
          existingT.assignedClassId = ot.assignedClassId;
          existingT.assignedClassName = ot.assignedClassName;
          existingT.employmentStatus = 'ACTIVE';
          existingT.accountStatus = 'ACTIVE';
          existingT.teacherCode = ot.teacherCode;
          existingT.authUid = existingT.authUid || `auth_${ot.id}`;
        }
      }
      safeLocalStorageSet(STORAGE_KEYS.TEACHERS, JSON.stringify(tList));
      localStorage.removeItem('thcs_banbo_teachers');
    } catch {
      // ignore
    }

    if (!localStorage.getItem(STORAGE_KEYS.CLASSES)) {
      safeLocalStorageSet(STORAGE_KEYS.CLASSES, JSON.stringify(INITIAL_CLASSES));
    }
    localStorage.removeItem('thcs_banbo_classes');

    // Tự động đồng bộ giáo viên chủ nhiệm đã được phân công và kích hoạt vào 20 lớp
    this.syncClassesWithAssignedTeachers();

    // Kiểm tra danh sách học sinh: Nếu người dùng đã chủ động xóa tất cả học sinh thì giữ nguyên danh sách rỗng
    const studentsClearedByUser = localStorage.getItem('thcs_banbo_all_students_deleted_by_user') === 'true';
    let currentStudents: Student[] = [];
    const rawV2 = localStorage.getItem(STORAGE_KEYS.STUDENTS) || localStorage.getItem('thcs_banbo_students');
    if (rawV2 !== null) {
      try {
        currentStudents = JSON.parse(rawV2);
      } catch {
        currentStudents = [];
      }
    }

    // Loại bỏ mọi học sinh demo cũ nếu còn sót lại
    currentStudents = currentStudents.filter(s => {
      if (!s) return false;
      if (s.isDemo === true) return false;
      if (s.source === 'DEMO') return false;
      if (s.id && (s.id.startsWith('stu_banbo_') || /^stu_[6-9]a[1-5]_\d{2}$/.test(s.id))) return false;
      return true;
    });

    // Loại bỏ vĩnh viễn các em học sinh đã xóa: Bùi Thị Diệp Thanh (7A1), Lò Diệp Hân (7A1), Bùi Văn Kiệt (9A2)
    currentStudents = currentStudents.filter(s => !isBlacklistedStudent(s));

    const syncedOfficialStudentsV5 = localStorage.getItem('thcs_banbo_sync_official_students_v5') === 'true';
    if (!syncedOfficialStudentsV5 || (currentStudents.length === 0 && !studentsClearedByUser)) {
      currentStudents = (currentStudents.length > 0 ? currentStudents : INITIAL_STUDENTS).filter(s => !isBlacklistedStudent(s));
      safeLocalStorageSet(STORAGE_KEYS.STUDENTS, JSON.stringify(currentStudents));
      localStorage.removeItem('thcs_banbo_students');
      safeLocalStorageSet('thcs_banbo_dataset_status', 'ACTIVE_DATASET');
      safeLocalStorageSet('thcs_banbo_sync_official_students_v5', 'true');
    } else {
      safeLocalStorageSet(STORAGE_KEYS.STUDENTS, JSON.stringify(currentStudents));
      localStorage.removeItem('thcs_banbo_students');
      safeLocalStorageSet('thcs_banbo_sync_official_students_v5', 'true');
    }

    // Dọn dẹp backup migration & bản nháp cũ ngay khi khởi tạo để giải phóng bộ nhớ trình duyệt
    cleanupLegacyAndTempStorage(false);

    // Làm sạch, nén nhẹ (chỉ lưu học sinh vắng/đi muộn/về sớm) và đồng bộ sĩ số trong toàn bộ báo cáo điểm danh
    try {
      const rawReports = localStorage.getItem(STORAGE_KEYS.REPORTS);
      if (rawReports) {
        const reps: AttendanceReport[] = JSON.parse(rawReports);
        let repsChanged = false;

        const studentsByClass = new Map<string, Student[]>();
        for (const s of currentStudents) {
          if (s.status !== 'active') continue;
          const k1 = s.classId?.toLowerCase();
          const k2 = s.className?.toUpperCase();
          if (k1) {
            if (!studentsByClass.has(k1)) studentsByClass.set(k1, []);
            studentsByClass.get(k1)!.push(s);
          }
          if (k2 && k2 !== k1) {
            if (!studentsByClass.has(k2)) studentsByClass.set(k2, []);
            studentsByClass.get(k2)!.push(s);
          }
        }

        for (const rep of reps) {
          const prevRecords = rep.records || [];
          const clsStudents = studentsByClass.get(rep.classId?.toLowerCase()) ||
                              studentsByClass.get(rep.className?.toUpperCase()) ||
                              [];

          let filteredRecords = prevRecords.filter(r => !isBlacklistedStudent(r));
          if (clsStudents.length > 0) {
            const validIds = new Set(clsStudents.map(s => s.id));
            const validCodes = new Set(clsStudents.map(s => s.studentCode || s.code));
            filteredRecords = filteredRecords.filter(
              r => validIds.has(r.studentId) || validCodes.has(r.studentCode || '')
            );
          }

          const compactedRecords = compactRecordsForStorage(filteredRecords);
          const recordsChanged = compactedRecords.length !== prevRecords.length;
          const totalChanged = clsStudents.length > 0 && rep.totalStudents !== clsStudents.length;

          if (recordsChanged || totalChanged) {
            rep.records = compactedRecords;
            if (clsStudents.length > 0) {
              const absentRecords = compactedRecords.filter(
                r => r.status === 'ABSENT_EXCUSED' || r.status === 'ABSENT_UNEXCUSED'
              );
              const excusedAbsentCount = compactedRecords.filter(r => r.status === 'ABSENT_EXCUSED').length;
              const unexcusedAbsentCount = compactedRecords.filter(r => r.status === 'ABSENT_UNEXCUSED').length;
              const lateCount = compactedRecords.filter(r => r.status === 'LATE').length;
              const earlyLeaveCount = compactedRecords.filter(r => r.status === 'EARLY_LEAVE').length;
              const absentCount = absentRecords.length;
              const bTotal = clsStudents.filter(s => s.boardingType === 'BOARDING').length;
              const bAbsent = absentRecords.filter(r => r.boardingType === 'BOARDING').length;
              const nbTotal = clsStudents.length - bTotal;
              const nbAbsent = absentCount - bAbsent;

              rep.totalStudents = clsStudents.length;
              rep.excusedAbsentCount = excusedAbsentCount;
              rep.unexcusedAbsentCount = unexcusedAbsentCount;
              rep.absentCount = absentCount;
              rep.presentCount = Math.max(0, clsStudents.length - absentCount);
              rep.lateCount = lateCount;
              rep.earlyLeaveCount = earlyLeaveCount;
              rep.boardingTotal = bTotal;
              rep.boardingAbsent = bAbsent;
              rep.boardingPresent = Math.max(0, bTotal - bAbsent);
              rep.boardingMealsExpected = Math.max(0, bTotal - bAbsent);
              rep.nonBoardingTotal = nbTotal;
              rep.nonBoardingAbsent = nbAbsent;
              rep.nonBoardingPresent = Math.max(0, nbTotal - nbAbsent);
              rep.dayTotal = nbTotal;
              rep.dayAbsent = nbAbsent;
              rep.dayPresent = Math.max(0, nbTotal - nbAbsent);
            }
            repsChanged = true;
          }
        }
        sharedReportsCache = reps;
        if (repsChanged) {
          safeLocalStorageSet(STORAGE_KEYS.REPORTS, JSON.stringify(reps));
        }
      }
    } catch {
      // ignore
    }

    // Đồng bộ chuẩn sĩ số cho 20 lớp chính thức (chuẩn 778 học sinh toàn trường)
    if (currentStudents.length > 0) {
      const classes = this.getClasses();
      const updatedClasses = classes.map(c => {
        const clsStudents = currentStudents.filter(s => (s.className === c.name || s.classId === c.id) && s.status === 'active');
        return {
          ...c,
          totalStudents: clsStudents.length > 0 ? clsStudents.length : c.totalStudents,
          boardingCount: clsStudents.filter(s => s.boardingType === 'BOARDING').length,
          nonBoardingCount: clsStudents.filter(s => s.boardingType !== 'BOARDING').length,
          dayCount: clsStudents.filter(s => s.boardingType !== 'BOARDING').length,
          maleCount: clsStudents.filter(s => s.gender === 'male').length,
          femaleCount: clsStudents.filter(s => s.gender === 'female').length,
        };
      });
      safeLocalStorageSet(STORAGE_KEYS.CLASSES, JSON.stringify(updatedClasses));
    }

    const storedSettings = localStorage.getItem(STORAGE_KEYS.SETTINGS);
    if (!storedSettings) {
      safeLocalStorageSet(STORAGE_KEYS.SETTINGS, JSON.stringify(DEFAULT_SETTINGS));
    } else {
      try {
        const parsed = JSON.parse(storedSettings);
        parsed.systemMode = 'PRODUCTION';
        parsed.rolloutMode = 'SCHOOL_WIDE';
        parsed.pilotMode = false;
        parsed.productionActivatedAt = parsed.productionActivatedAt || '2026-10-15T06:10:00.000Z';
        parsed.productionActivatedBy = parsed.productionActivatedBy || 'Phạm Ngọc Thúy';
        parsed.productionAttendanceStartDate = parsed.productionAttendanceStartDate || '2026-10-15';
        parsed.productionUrl = 'https://ais-pre-y2tlptayi6dmmqkeclltnn-168988181147.asia-southeast1.run.app';
        parsed.preProductionBackupStatus = 'VERIFIED';
        parsed.lastPreProductionBackupDate = parsed.lastPreProductionBackupDate || '2026-10-15T06:05:00.000Z';
        parsed.backupSchedule = 'DAILY';
        parsed.principalName = 'Hoàng Xuân Nhật';
        parsed.adminName = 'Phạm Ngọc Thúy';
        parsed.adminTitle = 'Tổng Phụ trách Đội';
        parsed.supportContact = parsed.supportContact || { ...DEFAULT_SETTINGS.supportContact };
        if (parsed.supportContact) {
          parsed.supportContact.bghName = 'Hoàng Xuân Nhật';
          parsed.supportContact.bghPhone = '0912 345 678';
          parsed.supportContact.tptName = 'Phạm Ngọc Thúy';
          parsed.supportContact.tptPhone = '0989 123 888';
        }
        parsed.fallbackProcedure = parsed.fallbackProcedure || DEFAULT_SETTINGS.fallbackProcedure;
        if (!Array.isArray(parsed.morningSchoolDaysWeekly)) {
          parsed.morningSchoolDaysWeekly = [...(DEFAULT_SETTINGS.morningSchoolDaysWeekly || [1, 2, 3, 4, 5])];
        }
        if (!Array.isArray(parsed.afternoonSchoolDaysWeekly)) {
          parsed.afternoonSchoolDaysWeekly = [...(DEFAULT_SETTINGS.afternoonSchoolDaysWeekly || [1, 2])];
        }
        safeLocalStorageSet(STORAGE_KEYS.SETTINGS, JSON.stringify(parsed));
      } catch {
        safeLocalStorageSet(STORAGE_KEYS.SETTINGS, JSON.stringify(DEFAULT_SETTINGS));
      }
    }

    if (!localStorage.getItem(STORAGE_KEYS.SESSION_RATES)) {
      safeLocalStorageSet(STORAGE_KEYS.SESSION_RATES, JSON.stringify([]));
    }

    if (!localStorage.getItem(STORAGE_KEYS.REPORTS)) {
      safeLocalStorageSet(STORAGE_KEYS.REPORTS, JSON.stringify([]));
    } else {
      // MIGRATION BẢO VỆ DỮ LIỆU CŨ: Bổ sung session='MORNING' cho reports & records cũ (Mục XLIX, L, LI)
      const migrationDone = localStorage.getItem('thcs_banbo_session_migration_completed') === 'true';
      if (!migrationDone) {
        try {
          const rawReports = localStorage.getItem(STORAGE_KEYS.REPORTS);
          if (rawReports) {
            const reportsList: AttendanceReport[] = JSON.parse(rawReports);
            if (Array.isArray(reportsList) && reportsList.length > 0) {
              const migrated = reportsList.map(r => {
                const sessionNorm = normalizeSession(r.session || 'MORNING');
                return compactReportForStorage({
                  ...r,
                  session: sessionNorm,
                  records: (r.records || []).map(rec => ({
                    ...rec,
                    session: sessionNorm,
                  })),
                });
              });
              safeLocalStorageSet(STORAGE_KEYS.REPORTS, JSON.stringify(migrated));
              sharedReportsCache = migrated;
            }
          }
          safeLocalStorageSet('thcs_banbo_session_migration_completed', 'true');
        } catch {
          // Bỏ qua lỗi parse
        }
      }
      localStorage.removeItem('thcs_banbo_backup_before_session_migration');
    }

    if (!localStorage.getItem(STORAGE_KEYS.LOGS)) {
      safeLocalStorageSet(STORAGE_KEYS.LOGS, JSON.stringify(INITIAL_AUDIT_LOGS));
    }

    try {
      const logsRaw = localStorage.getItem(STORAGE_KEYS.LOGS);
      const logs = logsRaw ? JSON.parse(logsRaw) : [];
      if (!logs.some((l: any) => l.action === 'ACTIVATE_PRODUCTION')) {
        logs.unshift({
          id: `log_act_prod_${Date.now()}`,
          timestamp: '2026-10-15 06:10:00',
          userId: 'user_tpt',
          userName: 'Phạm Ngọc Thúy',
          userRole: 'admin_tpt',
          action: 'ACTIVATE_PRODUCTION',
          entity: 'settings',
          entityId: 'production_go_live',
          description: 'KÍCH HOẠT VẬN HÀNH CHÍNH THỨC TOÀN TRƯỜNG (20 Lớp). Áp dụng từ ngày: 2026-10-15. URL: https://ais-pre-y2tlptayi6dmmqkeclltnn-168988181147.asia-southeast1.run.app. Phiên bản: 2.5.0-PROD',
          performedBy: 'Phạm Ngọc Thúy',
          performedAt: '2026-10-15T06:10:00.000Z',
        });
        safeLocalStorageSet(STORAGE_KEYS.LOGS, JSON.stringify(logs.slice(0, 200)));
      }
    } catch {
      // bỏ qua
    }

    this.initialized = true;
  }

  /**
   * Xóa toàn bộ tài khoản giáo viên với vai trò thử nghiệm để quản trị viên kích hoạt tài khoản chính thức
   */
  public clearDemoTeacherAccounts() {
    const adminEmails = [
      'vuhongphuongthcsbanbo@gmail.com',
      'phamngocthuy@thcsbanbo.edu.vn',
      'hoangxuannhat@thcsbanbo.edu.vn',
      'dodanhbinh@thcsbanbo.edu.vn',
    ];

    let currentUsers: User[] = [];
    try {
      const raw = localStorage.getItem(STORAGE_KEYS.USERS);
      currentUsers = raw ? JSON.parse(raw) : INITIAL_USERS;
    } catch {
      currentUsers = INITIAL_USERS;
    }

    // Giữ lại các tài khoản quản trị chính thức, loại bỏ các tài khoản thử nghiệm gvcn
    const keptUsers = currentUsers.filter(u => {
      const isNhat = (u.name || '').includes('Hoàng Xuân Nhật') || (u.fullName || '').includes('Hoàng Xuân Nhật');
      if (isNhat) {
        const r = u.role as string;
        if (
          r === 'teacher_gvcn' ||
          r === 'HEAD_TEACHER' ||
          r === 'teacher' ||
          r === 'TEACHER' ||
          r !== 'principal' ||
          (u.title || '').toLowerCase().includes('giáo viên') ||
          (u.title || '').toLowerCase().includes('gvcn') ||
          u.assignedClassName ||
          u.id !== 'user_bgh'
        ) {
          return false;
        }
      }
      const email = (u.email || '').toLowerCase().trim();
      const isOfficialAdmin = adminEmails.includes(email);
      const isLegacyTrial = u.id.startsWith('user_gv') || u.id === 'user_viewer';
      return isOfficialAdmin || (!isLegacyTrial && (u.role === 'admin_tpt' || u.role === 'ADMIN' || u.role === 'principal' || u.role === 'BOARD_OF_MANAGEMENT'));
    });

    // Đảm bảo Thầy/Cô Vũ Hồng Phương luôn tồn tại với quyền Admin
    if (!keptUsers.some(u => u.email.toLowerCase() === 'vuhongphuongthcsbanbo@gmail.com')) {
      keptUsers.unshift({
        id: 'user_vuhongphuong',
        username: 'vuhongphuong',
        name: 'Vũ Hồng Phương',
        fullName: 'Vũ Hồng Phương',
        email: 'vuhongphuongthcsbanbo@gmail.com',
        role: 'ADMIN',
        phone: '0988 567 899',
        title: 'Quản trị viên · THCS Bản Bo',
        accountStatus: 'ACTIVE',
        isActive: true,
        createdAt: '2026-08-15',
      });
    }

    safeLocalStorageSet(STORAGE_KEYS.USERS, JSON.stringify(keptUsers));

    // Đưa danh sách 20 GVCN về trạng thái NOT_CREATED (chờ kích hoạt chính thức)
    const rawTeachers = localStorage.getItem(STORAGE_KEYS.TEACHERS);
    if (rawTeachers) {
      try {
        const teachers: any[] = JSON.parse(rawTeachers);
        const updatedTeachers = teachers.map(t => {
          if (adminEmails.includes((t.email || '').toLowerCase().trim()) || t.role === 'ADMIN' || t.role === 'BOARD_OF_MANAGEMENT') {
            return { ...t, accountStatus: 'ACTIVE' };
          }
          return {
            ...t,
            accountStatus: 'NOT_CREATED',
            authUid: undefined,
            updatedAt: new Date().toISOString(),
          };
        });
        safeLocalStorageSet(STORAGE_KEYS.TEACHERS, JSON.stringify(updatedTeachers));
      } catch {
        // ignore
      }
    }

    // Nếu người dùng hiện tại là tài khoản gv thử nghiệm bị xóa, xóa session đăng nhập
    try {
      const rawCurrent = localStorage.getItem(STORAGE_KEYS.CURRENT_USER);
      const current = rawCurrent ? JSON.parse(rawCurrent) : null;
      if (current && (current.id.startsWith('user_gv_trial') || current.role === 'teacher_gvcn_trial')) {
        localStorage.removeItem(STORAGE_KEYS.CURRENT_USER);
      }
    } catch {
      // ignore
    }

    try {
      const rawLogs = localStorage.getItem(STORAGE_KEYS.LOGS);
      const logs = rawLogs ? JSON.parse(rawLogs) : [];
      logs.unshift({
        id: `log_purge_demo_${Date.now()}`,
        timestamp: new Date().toISOString(),
        userId: 'user_vuhongphuong',
        userName: 'Vũ Hồng Phương',
        userRole: 'admin_tpt',
        action: 'PURGE_DEMO_TEACHER_ACCOUNTS',
        entity: 'user',
        entityId: 'teachers',
        description: 'Xóa toàn bộ tài khoản giáo viên với vai trò thử nghiệm. Đưa 20 GVCN về trạng thái sẵn sàng để kích hoạt chính thức.',
        performedBy: 'Vũ Hồng Phương',
        performedAt: new Date().toISOString(),
      });
      safeLocalStorageSet(STORAGE_KEYS.LOGS, JSON.stringify(logs.slice(0, 200)));
    } catch {
      // ignore
    }

    safeLocalStorageSet('thcs_banbo_trial_teacher_accounts_purged_v3', 'true');
  }

  /**
   * Xóa toàn bộ dữ liệu về giáo viên chủ nhiệm demo (theo yêu cầu của người dùng)
   */
  public clearAllDemoHeadTeachersData() {
    const adminEmails = [
      'vuhongphuongthcsbanbo@gmail.com',
      'phamngocthuy@thcsbanbo.edu.vn',
      'hoangxuannhat@thcsbanbo.edu.vn',
    ];

    const demoTeacherNames = [
      'Nguyễn Văn An', 'Lò Thị Mai', 'Trần Thị Thu', 'Hoàng Văn Bình', 'Điêu Văn Tiến',
      'Trần Quốc Hưng', 'Hoàng Thị Lan', 'Lò Văn Chiến', 'Nông Thị Thảo', 'Đèo Văn Nam',
      'Vàng A Tủa', 'Lê Thị Hồng', 'Lý A Sùng', 'Nguyễn Thị Ngọc', 'Hà Văn Dũng',
      'Đặng Minh Tuấn', 'Nùng Thị Hoa', 'Vũ Đình Trọng', 'Mai Thị Hằng', 'Tạ Văn Quyết'
    ];

    const demoUserIds = [
      'user_gv6a1', 'user_gv6a2', 'user_gv6a3', 'user_gv6a4', 'user_gv6a5',
      'user_gv7a1', 'user_gv7a2', 'user_gv7a3', 'user_gv7a4', 'user_gv7a5',
      'user_gv8a1', 'user_gv8a2', 'user_gv8a3', 'user_gv8a4', 'user_gv8a5',
      'user_gv9a1', 'user_gv9a2', 'user_gv9a3', 'user_gv9a4', 'user_gv9a5',
    ];

    const demoTeacherIds = [
      'tch_6a1', 'tch_6a2', 'tch_6a3', 'tch_6a4', 'tch_6a5',
      'tch_7a1', 'tch_7a2', 'tch_7a3', 'tch_7a4', 'tch_7a5',
      'tch_8a1', 'tch_8a2', 'tch_8a3', 'tch_8a4', 'tch_8a5',
      'tch_9a1', 'tch_9a2', 'tch_9a3', 'tch_9a4', 'tch_9a5',
    ];

    // 1. Dọn dẹp danh sách Users: chỉ giữ lại tài khoản quản trị/BGH và các tài khoản thật do người dùng tạo/đăng ký
    try {
      const rawUsers = localStorage.getItem(STORAGE_KEYS.USERS);
      let users: User[] = rawUsers ? JSON.parse(rawUsers) : INITIAL_USERS;
      users = users.filter(u => {
        if (demoUserIds.includes(u.id)) return false;
        if (u.id.startsWith('user_gv6') || u.id.startsWith('user_gv7') || u.id.startsWith('user_gv8') || u.id.startsWith('user_gv9')) return false;
        const email = (u.email || '').toLowerCase().trim();
        if (adminEmails.includes(email)) return true;
        if (demoTeacherNames.includes(u.name || '') || demoTeacherNames.includes(u.fullName || '')) {
          return false;
        }
        return true;
      });
      safeLocalStorageSet(STORAGE_KEYS.USERS, JSON.stringify(users));
    } catch {
      // ignore
    }

    // 2. Dọn dẹp danh sách Teachers (Hồ sơ giáo viên)
    try {
      const rawTeachers = localStorage.getItem(STORAGE_KEYS.TEACHERS);
      if (rawTeachers) {
        let teachers: any[] = JSON.parse(rawTeachers);
        teachers = teachers.filter(t => {
          if (demoTeacherIds.includes(t.id)) return false;
          if (t.id.startsWith('tch_6') || t.id.startsWith('tch_7') || t.id.startsWith('tch_8') || t.id.startsWith('tch_9')) return false;
          const email = (t.email || '').toLowerCase().trim();
          if (adminEmails.includes(email)) return true;
          if (demoTeacherNames.includes(t.fullName || '')) return false;
          return true;
        });
        safeLocalStorageSet(STORAGE_KEYS.TEACHERS, JSON.stringify(teachers));
      }
    } catch {
      // ignore
    }

    // 3. Xóa thông tin GVCN demo trong 20 lớp (chỉ xóa nếu là demo, KHÔNG xóa giáo viên thực tế đã được phân công)
    try {
      const rawClasses = localStorage.getItem(STORAGE_KEYS.CLASSES);
      let classes: SchoolClass[] = rawClasses ? JSON.parse(rawClasses) : INITIAL_CLASSES;
      classes = classes.map(c => {
        const isDemo =
          (c.teacherName && demoTeacherNames.includes(c.teacherName)) ||
          (c.teacherId && (demoTeacherIds.includes(c.teacherId) || demoUserIds.includes(c.teacherId)));
        if (isDemo) {
          const defaultOfficial = INITIAL_CLASSES.find(ic => ic.id === c.id || ic.name === c.name);
          return {
            ...c,
            teacherId: defaultOfficial?.teacherId || undefined,
            teacherName: defaultOfficial?.teacherName || 'Chưa phân công',
            teacherPhone: defaultOfficial?.teacherPhone || undefined,
          };
        }
        return c;
      });
      safeLocalStorageSet(STORAGE_KEYS.CLASSES, JSON.stringify(classes));
      localStorage.removeItem('thcs_banbo_classes');
    } catch {
      // ignore
    }

    // 4. Xóa lịch sử phân công GVCN demo
    try {
      safeLocalStorageSet(STORAGE_KEYS.TEACHER_ASSIGNMENTS, JSON.stringify([]));
    } catch {
      // ignore
    }

    // 5. Xóa thông tin giáo viên demo trong báo cáo điểm danh nếu có
    try {
      const rawReports = localStorage.getItem(STORAGE_KEYS.REPORTS);
      if (rawReports) {
        let reports: AttendanceReport[] = JSON.parse(rawReports);
        let changed = false;
        reports = reports.map(r => {
          if (
            (r.teacherName && demoTeacherNames.includes(r.teacherName)) ||
            (r.submittedBy && demoTeacherNames.includes(r.submittedBy)) ||
            (r.teacherId && (demoTeacherIds.includes(r.teacherId) || demoUserIds.includes(r.teacherId)))
          ) {
            changed = true;
            return {
              ...r,
              teacherId: '',
              teacherName: 'Chưa phân công',
              submittedBy: 'Chưa phân công',
            };
          }
          return r;
        });
        if (changed) {
          this.saveReportsToLocalStorage(reports);
        }
      }
    } catch {
      // ignore
    }

    // 6. Nếu đang đăng nhập bằng tài khoản GVCN demo, xóa session đăng nhập
    try {
      const rawCurrent = localStorage.getItem(STORAGE_KEYS.CURRENT_USER);
      if (rawCurrent) {
        const current = JSON.parse(rawCurrent);
        if (current && (current.id.startsWith('user_gv') || demoUserIds.includes(current.id) || demoTeacherNames.includes(current.name || ''))) {
          localStorage.removeItem(STORAGE_KEYS.CURRENT_USER);
        }
      }
    } catch {
      // ignore
    }

    // 7. Ghi Audit log
    try {
      this.addAuditLog(
        'Vũ Hồng Phương',
        'Đã xóa toàn bộ dữ liệu mẫu về Giáo viên Chủ nhiệm (GVCN). Đưa danh sách 20 lớp về trạng thái chưa phân công để sẵn sàng nhập/phân công chính thức.',
        'teacher',
        'XÓA DỮ LIỆU GVCN DEMO'
      );
    } catch {
      // ignore
    }

    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('thcs_banbo_reports_changed'));
    }
  }

  // RESET TO DEMO DATA
  public resetToDemoData() {
    const todayStr = getTodayDateString();
    localStorage.removeItem('thcs_banbo_all_students_deleted_by_user');
    localStorage.removeItem('thcs_banbo_students');
    localStorage.removeItem('thcs_banbo_classes');
    safeLocalStorageSet(STORAGE_KEYS.USERS, JSON.stringify(INITIAL_USERS));
    safeLocalStorageSet(STORAGE_KEYS.CLASSES, JSON.stringify(INITIAL_CLASSES));
    safeLocalStorageSet(STORAGE_KEYS.STUDENTS, JSON.stringify(INITIAL_STUDENTS));
    safeLocalStorageSet('thcs_banbo_dataset_status', 'ACTIVE_DATASET');
    safeLocalStorageSet(STORAGE_KEYS.SETTINGS, JSON.stringify(DEFAULT_SETTINGS));
    this.syncClassesStudentCounts(INITIAL_STUDENTS);
    const initialReports = generateInitialReports(todayStr, INITIAL_STUDENTS, this.getClasses());
    this.saveReportsToLocalStorage(initialReports);
    localStorage.removeItem(STORAGE_KEYS.DAILY_OFFICIAL_REPORTS);
    safeLocalStorageSet(STORAGE_KEYS.LOGS, JSON.stringify(INITIAL_AUDIT_LOGS));
    this.addAuditLog('HỆ THỐNG', 'Khôi phục dữ liệu 20 lớp và 778 học sinh chuẩn Trường THCS Bản Bo', 'settings');
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('thcs_banbo_students_changed'));
      window.dispatchEvent(new CustomEvent('thcs_banbo_classes_changed'));
      window.dispatchEvent(new CustomEvent('thcs_banbo_reports_changed'));
    }
  }

  // CLEAR DEMO REPORTS (Section AQ: XÓA DỮ LIỆU DEMO để dùng thật)
  public clearDemoReports(date?: string) {
    if (date) {
      const reports = this.getReports().filter(r => r.date !== date);
      this.saveReportsToLocalStorage(reports);
    } else {
      this.saveReportsToLocalStorage([]);
    }
    localStorage.removeItem(STORAGE_KEYS.DAILY_OFFICIAL_REPORTS);
    this.addAuditLog('HỆ THỐNG', 'Xóa dữ liệu báo cáo sĩ số thử nghiệm để sẵn sàng đưa hệ thống vào sử dụng chính thức', 'report', 'XÓA DỮ LIỆU DEMO');
  }

  // USERS
  public getUsers(): User[] {
    this.init();
    const demoTeacherNames = [
      'Nguyễn Văn An', 'Lò Thị Mai', 'Trần Thị Thu', 'Hoàng Văn Bình', 'Điêu Văn Tiến',
      'Trần Quốc Hưng', 'Hoàng Thị Lan', 'Lò Văn Chiến', 'Nông Thị Thảo', 'Đèo Văn Nam',
      'Vàng A Tủa', 'Lê Thị Hồng', 'Lý A Sùng', 'Nguyễn Thị Ngọc', 'Hà Văn Dũng',
      'Đặng Minh Tuấn', 'Nùng Thị Hoa', 'Vũ Đình Trọng', 'Mai Thị Hằng', 'Tạ Văn Quyết'
    ];
    const demoUserIds = [
      'user_gv6a1', 'user_gv6a2', 'user_gv6a3', 'user_gv6a4', 'user_gv6a5',
      'user_gv7a1', 'user_gv7a2', 'user_gv7a3', 'user_gv7a4', 'user_gv7a5',
      'user_gv8a1', 'user_gv8a2', 'user_gv8a3', 'user_gv8a4', 'user_gv8a5',
      'user_gv9a1', 'user_gv9a2', 'user_gv9a3', 'user_gv9a4', 'user_gv9a5',
    ];

    try {
      const raw = localStorage.getItem(STORAGE_KEYS.USERS);
      const list: User[] = raw ? JSON.parse(raw) : INITIAL_USERS;
      return list.filter(u => {
        if (demoUserIds.includes(u.id)) return false;
        if (u.id.startsWith('user_gv6') || u.id.startsWith('user_gv7') || u.id.startsWith('user_gv8') || u.id.startsWith('user_gv9')) return false;
        if (demoTeacherNames.includes(u.name || '') || demoTeacherNames.includes(u.fullName || '')) return false;

        const isNhat = (u.name || '').includes('Hoàng Xuân Nhật') || (u.fullName || '').includes('Hoàng Xuân Nhật');
        if (isNhat) {
          const r = u.role as string;
          if (
            u.id !== 'user_bgh' &&
            (r === 'teacher_gvcn' ||
             r === 'HEAD_TEACHER' ||
             r === 'teacher' ||
             r === 'TEACHER' ||
             r !== 'principal' ||
             (u.title || '').toLowerCase().includes('giáo viên') ||
             (u.title || '').toLowerCase().includes('gvcn') ||
             u.assignedClassName)
          ) {
            return false;
          }
        }
        return true;
      });
    } catch {
      return INITIAL_USERS;
    }
  }

  public saveUser(user: User) {
    const users = this.getUsers();
    const idx = users.findIndex(u => u.id === user.id);
    if (idx >= 0) {
      users[idx] = user;
    } else {
      users.push(user);
    }
    safeLocalStorageSet(STORAGE_KEYS.USERS, JSON.stringify(users));

    // Cập nhật người dùng hiện tại nếu trùng id
    const current = this.getCurrentUser();
    if (current && current.id === user.id) {
      this.setCurrentUser({ ...current, ...user });
    }

    // Tự động đồng bộ sang danh sách lớp học nếu user là GVCN có phân công lớp
    if ((user.assignedClassName || user.assignedClassId) && (user.role === 'HEAD_TEACHER' || user.role === 'teacher_gvcn' || (user.role as string) === 'TEACHER')) {
      try {
        const raw = localStorage.getItem(STORAGE_KEYS.CLASSES);
        const classes: SchoolClass[] = raw ? JSON.parse(raw) : INITIAL_CLASSES;
        const targetClass = classes.find(
          c => c.id === user.assignedClassId || c.name === user.assignedClassName || c.name === user.assignedClassId
        );
        if (targetClass) {
          targetClass.teacherId = user.id;
          targetClass.teacherName = user.fullName || user.name;
          targetClass.teacherPhone = user.phone || targetClass.teacherPhone;
          safeLocalStorageSet(STORAGE_KEYS.CLASSES, JSON.stringify(classes));
        }
      } catch {
        // ignore
      }
    }

    this.syncClassesWithAssignedTeachers();
    window.dispatchEvent(new CustomEvent('thcs_banbo_reports_changed'));
    window.dispatchEvent(new CustomEvent('thcs_banbo_users_changed'));
  }

  public updateUserStatus(userId: string, isActive: boolean) {
    const users = this.getUsers();
    const target = users.find(u => u.id === userId);
    if (target) {
      target.isActive = isActive;
      safeLocalStorageSet(STORAGE_KEYS.USERS, JSON.stringify(users));
      this.syncClassesWithAssignedTeachers();
    }
  }

  // CURRENT AUTH USER
  public getCurrentUser(): User | null {
    try {
      const raw = localStorage.getItem(STORAGE_KEYS.CURRENT_USER);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && parsed.id) return parsed;
      }
    } catch {
      // ignore
    }
    return null;
  }

  public setCurrentUser(user: User | null) {
    if (user) {
      safeLocalStorageSet(STORAGE_KEYS.CURRENT_USER, JSON.stringify(user));
    } else {
      localStorage.removeItem(STORAGE_KEYS.CURRENT_USER);
    }
  }

  /**
   * Tự động quét và đồng bộ thông tin GVCN từ danh sách tài khoản người dùng và hồ sơ giáo viên vào bảng 20 lớp
   */
  public syncClassesWithAssignedTeachers() {
    try {
      const users = this.getUsers();
      let teachers: any[] = [];
      try {
        const rawT = localStorage.getItem(STORAGE_KEYS.TEACHERS);
        teachers = rawT ? JSON.parse(rawT) : [];
      } catch {
        // ignore
      }

      const raw = localStorage.getItem(STORAGE_KEYS.CLASSES);
      let classes: SchoolClass[] = raw ? JSON.parse(raw) : INITIAL_CLASSES;

      let changed = false;
      classes = classes.map(cls => {
        const clsNameNorm = cls.name.trim().toUpperCase();
        const clsIdNorm = cls.id.trim().toLowerCase();

        // 1. Tìm từ Users
        const assignedUser = users.find(u => {
          if (u.accountStatus === 'LOCKED' || u.isActive === false) return false;
          const uClass = (u.assignedClassName || '').trim().toUpperCase();
          const uClassId = (u.assignedClassId || '').trim().toLowerCase();
          return (
            (uClass && (uClass === clsNameNorm || `LỚP ${uClass}` === clsNameNorm)) ||
            (uClassId && (uClassId === clsIdNorm || uClassId === `cls_${clsNameNorm.toLowerCase()}`)) ||
            (cls.teacherId && (u.id === cls.teacherId || u.teacherId === cls.teacherId))
          );
        });

        // 2. Tìm từ Teachers nếu chưa thấy ở Users
        const assignedTeacher = !assignedUser ? teachers.find(t => {
          if (t.employmentStatus === 'LEFT') return false;
          const tClass = (t.assignedClassName || '').trim().toUpperCase();
          const tClassId = (t.assignedClassId || '').trim().toLowerCase();
          return (
            (tClass && (tClass === clsNameNorm || `LỚP ${tClass}` === clsNameNorm)) ||
            (tClassId && (tClassId === clsIdNorm || tClassId === `cls_${clsNameNorm.toLowerCase()}`)) ||
            (cls.teacherId && t.id === cls.teacherId)
          );
        }) : null;

        // 3. Lớp mặc định chính thức
        const defaultClass = INITIAL_CLASSES.find(ic => ic.id === cls.id || ic.name === cls.name);

        let newTeacherName = cls.teacherName;
        let newTeacherId = cls.teacherId;
        let newTeacherPhone = cls.teacherPhone;

        if (assignedUser) {
          newTeacherName = assignedUser.fullName || assignedUser.name;
          newTeacherId = assignedUser.id;
          newTeacherPhone = assignedUser.phone || cls.teacherPhone || defaultClass?.teacherPhone || '';
        } else if (assignedTeacher) {
          newTeacherName = assignedTeacher.fullName;
          newTeacherId = assignedTeacher.id;
          newTeacherPhone = assignedTeacher.phone || cls.teacherPhone || defaultClass?.teacherPhone || '';
        } else if ((!cls.teacherName || cls.teacherName === 'Chưa phân công') && defaultClass?.teacherName) {
          newTeacherName = defaultClass.teacherName;
          newTeacherId = defaultClass.teacherId;
          newTeacherPhone = defaultClass.teacherPhone || '';
        }

        if (cls.teacherName !== newTeacherName || cls.teacherId !== newTeacherId || cls.teacherPhone !== newTeacherPhone) {
          changed = true;
          return {
            ...cls,
            teacherId: newTeacherId,
            teacherName: newTeacherName,
            teacherPhone: newTeacherPhone,
          };
        }
        return cls;
      });

      if (changed) {
        safeLocalStorageSet(STORAGE_KEYS.CLASSES, JSON.stringify(classes));
        localStorage.removeItem('thcs_banbo_classes');
        window.dispatchEvent(new CustomEvent('thcs_banbo_reports_changed'));
        window.dispatchEvent(new CustomEvent('thcs_banbo_classes_changed'));
      }
    } catch {
      // ignore
    }
  }

  // CLASSES (Dynamic - never hardcode count)
  public getClasses(): SchoolClass[] {
    this.init();
    try {
      const raw = localStorage.getItem(STORAGE_KEYS.CLASSES);
      const classes: SchoolClass[] = raw ? JSON.parse(raw) : INITIAL_CLASSES;
      const students = this.getStudents();
      const users = this.getUsers();
      let teachers: any[] = [];
      try {
        const rawT = localStorage.getItem(STORAGE_KEYS.TEACHERS);
        teachers = rawT ? JSON.parse(rawT) : [];
      } catch {
        // ignore
      }

      const demoTeacherNames = [
        'Nguyễn Văn An', 'Lò Thị Mai', 'Trần Thị Thu', 'Hoàng Văn Bình', 'Điêu Văn Tiến',
        'Trần Quốc Hưng', 'Hoàng Thị Lan', 'Lò Văn Chiến', 'Nông Thị Thảo', 'Đèo Văn Nam',
        'Vàng A Tủa', 'Lê Thị Hồng', 'Lý A Sùng', 'Nguyễn Thị Ngọc', 'Hà Văn Dũng',
        'Đặng Minh Tuấn', 'Nùng Thị Hoa', 'Vũ Đình Trọng', 'Mai Thị Hằng', 'Tạ Văn Quyết'
      ];

      // Dynamically calculate class statistics from actual students
      return classes.map(cls => {
        const clsStudents = students.filter(
          s =>
            (s.classId === cls.id ||
              s.className === cls.name ||
              s.classId === cls.name ||
              normalizeClassKey(s.classId || s.className) === normalizeClassKey(cls.id || cls.name)) &&
            (s.status === 'active' || !s.status)
        );
        const maleCount = clsStudents.filter(s => s.gender === 'male').length;
        const femaleCount = clsStudents.filter(s => s.gender === 'female').length;
        const boardingCount = clsStudents.filter(s => s.boardingType === 'BOARDING').length;
        const nonBoardingCount = clsStudents.filter(s => s.boardingType !== 'BOARDING').length;

        const isDemo = cls.teacherName && demoTeacherNames.includes(cls.teacherName);
        let finalTeacherName = isDemo ? 'Chưa phân công' : (cls.teacherName || 'Chưa phân công');
        let finalTeacherId = isDemo ? undefined : cls.teacherId;
        let finalTeacherPhone = isDemo ? undefined : cls.teacherPhone;

        const clsNameNorm = cls.name.trim().toUpperCase();
        const clsIdNorm = cls.id.trim().toLowerCase();

        // 1. Tự động tìm kiếm giáo viên chủ nhiệm tương ứng từ bảng tài khoản người dùng đã phân công
        const assignedUser = users.find(u => {
          if (u.accountStatus === 'LOCKED' || u.isActive === false) return false;
          const uClass = (u.assignedClassName || '').trim().toUpperCase();
          const uClassId = (u.assignedClassId || '').trim().toLowerCase();
          return (
            (uClass && (uClass === clsNameNorm || `LỚP ${uClass}` === clsNameNorm)) ||
            (uClassId && (uClassId === clsIdNorm || uClassId === `cls_${clsNameNorm.toLowerCase()}`)) ||
            (cls.teacherId && (u.id === cls.teacherId || u.teacherId === cls.teacherId))
          );
        });

        // 2. Tìm kiếm trong hồ sơ giáo viên nếu chưa tìm thấy ở user
        const assignedTeacher = !assignedUser ? teachers.find(t => {
          if (t.employmentStatus === 'LEFT') return false;
          const tClass = (t.assignedClassName || '').trim().toUpperCase();
          const tClassId = (t.assignedClassId || '').trim().toLowerCase();
          return (
            (tClass && (tClass === clsNameNorm || `LỚP ${tClass}` === clsNameNorm)) ||
            (tClassId && (tClassId === clsIdNorm || tClassId === `cls_${clsNameNorm.toLowerCase()}`)) ||
            (cls.teacherId && t.id === cls.teacherId)
          );
        }) : null;

        // 3. Fallback theo bảng phân công chính thức THCS Bản Bo
        const defaultClass = INITIAL_CLASSES.find(ic => ic.id === cls.id || ic.name === cls.name);

        if (assignedUser) {
          finalTeacherName = assignedUser.fullName || assignedUser.name;
          finalTeacherId = assignedUser.id;
          finalTeacherPhone = assignedUser.phone || finalTeacherPhone || defaultClass?.teacherPhone;
        } else if (assignedTeacher) {
          finalTeacherName = assignedTeacher.fullName;
          finalTeacherId = assignedTeacher.id;
          finalTeacherPhone = assignedTeacher.phone || finalTeacherPhone || defaultClass?.teacherPhone;
        } else if ((!finalTeacherName || finalTeacherName === 'Chưa phân công') && defaultClass?.teacherName) {
          finalTeacherName = defaultClass.teacherName;
          finalTeacherId = defaultClass.teacherId;
          finalTeacherPhone = defaultClass.teacherPhone || finalTeacherPhone;
        }

        return {
          ...cls,
          teacherName: finalTeacherName,
          teacherId: finalTeacherId,
          teacherPhone: finalTeacherPhone,
          totalStudents: clsStudents.length,
          maleCount,
          femaleCount,
          boardingCount,
          dayCount: nonBoardingCount,
          nonBoardingCount,
        };
      });
    } catch {
      return INITIAL_CLASSES;
    }
  }

  public getClassById(classId: string): SchoolClass | undefined {
    if (!classId) return undefined;
    const clean = classId.trim().toUpperCase();
    const cleanId = classId.trim().toLowerCase();
    return this.getClasses().find(
      c =>
        c.id === classId ||
        c.id.toLowerCase() === cleanId ||
        c.name.toUpperCase() === clean ||
        c.code?.toUpperCase() === clean ||
        c.id.toLowerCase() === `cls_${clean.toLowerCase()}`
    );
  }

  public saveClass(cls: SchoolClass) {
    const classes = this.getClasses();
    const idx = classes.findIndex(c => c.id === cls.id || c.name === cls.name);
    if (idx >= 0) {
      classes[idx] = cls;
    } else {
      classes.push(cls);
    }
    safeLocalStorageSet(STORAGE_KEYS.CLASSES, JSON.stringify(classes));
    window.dispatchEvent(new CustomEvent('thcs_banbo_reports_changed'));
    window.dispatchEvent(new CustomEvent('thcs_banbo_classes_changed'));
  }

  public saveAllClasses(classes: SchoolClass[]) {
    safeLocalStorageSet(STORAGE_KEYS.CLASSES, JSON.stringify(classes));
    window.dispatchEvent(new CustomEvent('thcs_banbo_reports_changed'));
    window.dispatchEvent(new CustomEvent('thcs_banbo_classes_changed'));
  }

  public deleteClass(classId: string): boolean {
    const students = this.getStudents();
    const hasStudents = students.some(
      s => (s.classId === classId || s.className === classId) && s.status === 'active'
    );
    if (hasStudents) {
      return false; // Cannot delete class with active students
    }
    const classes = this.getClasses().filter(c => c.id !== classId && c.name !== classId);
    safeLocalStorageSet(STORAGE_KEYS.CLASSES, JSON.stringify(classes));
    return true;
  }

  // STUDENTS (Section B: Fixed boardingType)
  public getStudents(): Student[] {
    this.init();
    try {
      const raw = localStorage.getItem(STORAGE_KEYS.STUDENTS);
      let list: Student[] = raw ? JSON.parse(raw) : [];

      // Phục hồi từ key legacy nếu key chính đang trống VÀ người dùng chưa từng xóa
      const studentsClearedByUser = localStorage.getItem('thcs_banbo_all_students_deleted_by_user') === 'true';
      if (!studentsClearedByUser && (!Array.isArray(list) || list.length === 0)) {
        const legacyRaw = localStorage.getItem('thcs_banbo_students');
        if (legacyRaw) {
          try {
            const legacyList = JSON.parse(legacyRaw);
            if (Array.isArray(legacyList) && legacyList.length > 0) {
              list = legacyList;
              safeLocalStorageSet(STORAGE_KEYS.STUDENTS, JSON.stringify(list));
              localStorage.removeItem('thcs_banbo_students');
            }
          } catch {
            // bỏ qua
          }
        }
      }

      // Loại bỏ hoàn toàn mọi học sinh demo giả lập và các học sinh đã bị xóa
      const filtered = list.filter(s => {
        if (!s) return false;
        if (s.isDemo === true) return false;
        if (s.source === 'DEMO') return false;
        if (s.id && (s.id.startsWith('stu_banbo_') || /^stu_[6-9]a[1-5]_\d{2}$/.test(s.id))) return false;
        if (isBlacklistedStudent(s)) return false;
        return true;
      });

      if (filtered.length !== list.length) {
        safeLocalStorageSet(STORAGE_KEYS.STUDENTS, JSON.stringify(filtered));
      }

      // Ensure boardingType compatibility
      return filtered.map(s => ({
        ...s,
        boardingType: s.boardingType || (s.studentType === 'boarding' ? 'BOARDING' : (s.boardingType === 'UNSET' ? 'UNSET' : 'NON_BOARDING')),
      }));
    } catch {
      return [];
    }
  }

  public saveAllStudents(students: Student[]) {
    safeLocalStorageSet(STORAGE_KEYS.STUDENTS, JSON.stringify(students));
    localStorage.removeItem('thcs_banbo_students');
    localStorage.removeItem('thcs_banbo_all_students_deleted_by_user');
    supabaseService.saveStudentsBatchToSupabase(students).catch(() => {});
  }

  /**
   * XÓA TOÀN BỘ TẤT CẢ HỌC SINH TRONG HỆ THỐNG
   * Đưa danh sách học sinh về 0 để nhà trường nhập danh sách chính thức mới
   */
  public deleteAllStudents(performedByName: string = 'Quản trị viên'): { success: boolean; count: number } {
    const prev = this.getStudents();
    const count = prev.length;
    safeLocalStorageSet(STORAGE_KEYS.STUDENTS, JSON.stringify([]));
    localStorage.removeItem('thcs_banbo_students');
    localStorage.removeItem('thcs_banbo_classes');
    safeLocalStorageSet('thcs_banbo_all_students_deleted_by_user', 'true');
    safeLocalStorageSet('thcs_banbo_demo_cleared', 'true');
    safeLocalStorageSet('thcs_banbo_dataset_status', 'NO_DATA');

    // Đặt lại số lượng học sinh của 20 lớp chính thức về 0
    const classes = this.getClasses();
    const updatedClasses = classes.map(c => ({
      ...c,
      totalStudents: 0,
      maleCount: 0,
      femaleCount: 0,
      boardingCount: 0,
      nonBoardingCount: 0,
      dayCount: 0,
    }));
    safeLocalStorageSet(STORAGE_KEYS.CLASSES, JSON.stringify(updatedClasses));
    this.saveReportsToLocalStorage([]);
    localStorage.removeItem(STORAGE_KEYS.DAILY_OFFICIAL_REPORTS);

    this.addAuditLog(
      performedByName,
      `Đã xóa toàn bộ ${count} học sinh trong hệ thống. Sĩ số các lớp được đặt lại về 0 để sẵn sàng tải tệp danh sách mới.`,
      'student',
      'XÓA TẤT CẢ HỌC SINH'
    );

    try {
      supabaseService.deleteAllStudentsFromSupabase().catch(() => {});
      supabaseService.pushAllToSupabase().catch(() => {});
    } catch {
      // ignore
    }

    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('thcs_banbo_reports_changed'));
      window.dispatchEvent(new CustomEvent('thcs_banbo_students_changed'));
    }

    return { success: true, count };
  }

  /**
   * Khôi phục lại học sinh danh sách gốc của 20 lớp Trường THCS Bản Bo
   */
  public restoreDefaultStudents(performedByName: string = 'Quản trị viên'): { success: boolean; count: number } {
    localStorage.removeItem('thcs_banbo_all_students_deleted_by_user');
    localStorage.removeItem('thcs_banbo_students');
    localStorage.removeItem('thcs_banbo_classes');
    const validStudents = INITIAL_STUDENTS.filter(s => !isBlacklistedStudent(s));
    safeLocalStorageSet(STORAGE_KEYS.STUDENTS, JSON.stringify(validStudents));
    const classes = this.getClasses();
    const updatedClasses = classes.map(c => {
      const clsStudents = validStudents.filter(s => s.className === c.name && s.status === 'active');
      const boardingCount = clsStudents.filter(s => s.boardingType === 'BOARDING' || s.studentType === 'boarding').length;
      const maleCount = clsStudents.filter(s => s.gender === 'male').length;
      const femaleCount = clsStudents.filter(s => s.gender === 'female').length;
      return {
        ...c,
        totalStudents: clsStudents.length,
        boardingCount,
        nonBoardingCount: clsStudents.length - boardingCount,
        dayCount: clsStudents.length - boardingCount,
        maleCount,
        femaleCount,
      };
    });
    safeLocalStorageSet(STORAGE_KEYS.CLASSES, JSON.stringify(updatedClasses));

    this.addAuditLog(
      performedByName,
      `Đã khôi phục thành công ${INITIAL_STUDENTS.length} học sinh chính thức của 20 lớp Trường THCS Bản Bo.`,
      'student',
      'KHÔI PHỤC HỌC SINH'
    );

    try {
      supabaseService.saveStudentsBatchToSupabase(INITIAL_STUDENTS).catch(() => {});
      supabaseService.pushAllToSupabase().catch(() => {});
    } catch {
      // ignore
    }

    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('thcs_banbo_students_changed'));
      window.dispatchEvent(new CustomEvent('thcs_banbo_classes_changed'));
      window.dispatchEvent(new CustomEvent('thcs_banbo_reports_changed'));
    }

    return { success: true, count: INITIAL_STUDENTS.length };
  }

  /**
   * XÓA TOÀN BỘ DỮ LIỆU HỌC SINH DEMO
   * Giúp nhà trường có trạng thái sạch 100% để tải dữ liệu học sinh chuẩn
   */
  public clearAllDemoStudents(currentUserName: string = 'Phạm Ngọc Thúy') {
    const prev = this.getStudents();
    let realStudents = prev.filter(s => {
      if (!s) return false;
      if (s.isDemo === true) return false;
      if (s.source === 'DEMO') return false;
      if (s.id && (s.id.startsWith('stu_banbo_') || /^stu_[6-9]a[1-5]_\d{2}$/.test(s.id))) return false;
      return true;
    });

    if (realStudents.length === 0 && INITIAL_STUDENTS.length > 0) {
      realStudents = INITIAL_STUDENTS;
    }

    safeLocalStorageSet(STORAGE_KEYS.STUDENTS, JSON.stringify(realStudents));
    localStorage.removeItem('thcs_banbo_students');
    safeLocalStorageSet('thcs_banbo_demo_cleared', 'true');
    safeLocalStorageSet('thcs_banbo_all_students_deleted_by_user', 'false');
    safeLocalStorageSet('thcs_banbo_dataset_status', 'ACTIVE_DATASET');

    // Đồng bộ lại số lượng học sinh trong 20 lớp chính thức
    const classes = this.getClasses();
    const updatedClasses = classes.map(c => {
      const clsStudents = realStudents.filter(
        s =>
          (s.className === c.name || normalizeClassKey(s.classId || s.className) === normalizeClassKey(c.id || c.name)) &&
          (s.status === 'active' || !s.status)
      );
      return {
        ...c,
        totalStudents: clsStudents.length,
        maleCount: clsStudents.filter(s => s.gender === 'male').length,
        femaleCount: clsStudents.filter(s => s.gender === 'female').length,
        boardingCount: clsStudents.filter(s => s.boardingType === 'BOARDING').length,
        nonBoardingCount: clsStudents.filter(s => s.boardingType !== 'BOARDING').length,
        dayCount: clsStudents.filter(s => s.boardingType !== 'BOARDING').length,
      };
    });
    safeLocalStorageSet(STORAGE_KEYS.CLASSES, JSON.stringify(updatedClasses));
    localStorage.removeItem('thcs_banbo_classes');

    this.addAuditLog(
      currentUserName,
      `Đã xóa toàn bộ dữ liệu học sinh demo (${prev.length - realStudents.length} học sinh). Cơ sở dữ liệu hiện có ${realStudents.length} học sinh thật.`,
      'student',
      'XÓA HỌC SINH DEMO'
    );

    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('thcs_banbo_reports_changed'));
      window.dispatchEvent(new CustomEvent('thcs_banbo_students_changed'));
    }
  }

  public getStudentsByClass(classId: string): Student[] {
    const norm = normalizeClassKey(classId);
    return this.getStudents().filter(
      s =>
        (s.classId === classId ||
          s.className === classId ||
          normalizeClassKey(s.className) === norm ||
          normalizeClassKey(s.classId) === norm) &&
        (s.status === 'active' || !s.status)
    );
  }

  public syncClassesStudentCounts(studentsList?: Student[]) {
    const students = studentsList || this.getStudents();
    const classes = this.getClasses();
    const updatedClasses = classes.map(c => {
      const clsStudents = students.filter(
        s => (s.className === c.name || s.classId === c.id) && s.status === 'active'
      );
      return {
        ...c,
        totalStudents: clsStudents.length,
        maleCount: clsStudents.filter(s => s.gender === 'male').length,
        femaleCount: clsStudents.filter(s => s.gender === 'female').length,
        boardingCount: clsStudents.filter(s => s.boardingType === 'BOARDING').length,
        nonBoardingCount: clsStudents.filter(s => s.boardingType !== 'BOARDING').length,
        dayCount: clsStudents.filter(s => s.boardingType !== 'BOARDING').length,
      };
    });
    safeLocalStorageSet(STORAGE_KEYS.CLASSES, JSON.stringify(updatedClasses));
    localStorage.removeItem('thcs_banbo_classes');
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('thcs_banbo_classes_changed'));
    }
  }

  public saveStudent(student: Student) {
    const students = this.getStudents();
    const idx = students.findIndex(s => s.id === student.id);
    const normalized: Student = {
      ...student,
      boardingType: student.boardingType || 'NON_BOARDING',
      studentType: student.boardingType === 'BOARDING' ? 'boarding' : 'day',
    };
    if (idx >= 0) {
      students[idx] = normalized;
    } else {
      students.push(normalized);
    }
    localStorage.removeItem('thcs_banbo_all_students_deleted_by_user');
    safeLocalStorageSet(STORAGE_KEYS.STUDENTS, JSON.stringify(students));
    localStorage.removeItem('thcs_banbo_students');
    this.syncClassesStudentCounts(students);
    supabaseService.saveStudentToSupabase(normalized).catch(() => {});
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('thcs_banbo_students_changed'));
    }
  }

  // Update Boarding Type (Only Admin/TPT permitted)
  public updateStudentBoardingType(studentId: string, newType: BoardingType, updatedBy: string): boolean {
    const students = this.getStudents();
    const target = students.find(s => s.id === studentId);
    if (!target) return false;

    const oldTypeLabel = target.boardingType === 'BOARDING' ? 'Bán trú' : target.boardingType === 'UNSET' ? 'Chưa xác định' : 'Ngoại trú';
    const newTypeLabel = newType === 'BOARDING' ? 'Bán trú' : newType === 'UNSET' ? 'Chưa xác định' : 'Ngoại trú';

    target.boardingType = newType;
    target.studentType = newType === 'BOARDING' ? 'boarding' : 'day';
    localStorage.removeItem('thcs_banbo_all_students_deleted_by_user');
    safeLocalStorageSet(STORAGE_KEYS.STUDENTS, JSON.stringify(students));
    localStorage.removeItem('thcs_banbo_students');
    this.syncClassesStudentCounts(students);
    supabaseService.saveStudentToSupabase(target).catch(() => {});

    this.addAuditLog(
      updatedBy,
      `Thay đổi diện học sinh ${target.fullName} (${target.className}) từ ${oldTypeLabel} thành ${newTypeLabel}`,
      'student',
      'ĐỔI LOẠI BÁN TRÚ',
      'admin_tpt'
    );
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('thcs_banbo_students_changed'));
    }
    return true;
  }

  public batchSaveStudents(newStudents: Student[]) {
    const students = this.getStudents();
    const map = new Map<string, Student>();
    students.forEach(s => map.set(s.id, s));
    newStudents.forEach(s => {
      const normalized: Student = {
        ...s,
        boardingType: s.boardingType || 'NON_BOARDING',
        studentType: s.boardingType === 'BOARDING' ? 'boarding' : 'day',
      };
      map.set(s.id, normalized);
    });
    const merged = Array.from(map.values());
    localStorage.removeItem('thcs_banbo_all_students_deleted_by_user');
    safeLocalStorageSet(STORAGE_KEYS.STUDENTS, JSON.stringify(merged));
    localStorage.removeItem('thcs_banbo_students');
    this.syncClassesStudentCounts(merged);
    supabaseService.saveStudentsBatchToSupabase(newStudents).catch(() => {});
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('thcs_banbo_students_changed'));
    }
  }

  public deleteStudent(studentId: string) {
    // Lưu vào danh sách các ID đã xóa vĩnh viễn
    try {
      const rawDeleted = localStorage.getItem('thcs_banbo_deleted_student_ids');
      const deletedSet: string[] = rawDeleted ? JSON.parse(rawDeleted) : [];
      if (!deletedSet.includes(studentId)) {
        deletedSet.push(studentId);
        safeLocalStorageSet('thcs_banbo_deleted_student_ids', JSON.stringify(deletedSet));
      }
    } catch {
      // ignore
    }

    const students = this.getStudents().filter(s => s.id !== studentId && !isBlacklistedStudent(s));
    safeLocalStorageSet(STORAGE_KEYS.STUDENTS, JSON.stringify(students));
    localStorage.removeItem('thcs_banbo_students');
    this.syncClassesStudentCounts(students);

    // Xóa học sinh này khỏi toàn bộ báo cáo điểm danh hiện có (bảo toàn định dạng nén)
    try {
      const reps = this.getReports();
      if (reps.length > 0) {
        let changed = false;
        const activeByClass = new Map<string, Student[]>();
        for (const s of students) {
          if (s.status !== 'active' && s.status) continue;
          const k1 = normalizeClassKey(s.classId || s.className);
          if (k1) {
            if (!activeByClass.has(k1)) activeByClass.set(k1, []);
            activeByClass.get(k1)!.push(s);
          }
        }

        for (const rep of reps) {
          const prevLen = rep.records?.length || 0;
          rep.records = compactRecordsForStorage(
            (rep.records || []).filter(r => r.studentId !== studentId && !isBlacklistedStudent(r))
          );
          const clsStudents = activeByClass.get(normalizeClassKey(rep.classId || rep.className)) || [];
          const hadDeletedRecord = rep.records.length !== prevLen;
          const sizeChanged = clsStudents.length > 0 && rep.totalStudents !== clsStudents.length;
          if (hadDeletedRecord || sizeChanged) {
            const total = clsStudents.length > 0 ? clsStudents.length : Math.max(0, (rep.totalStudents || 0) - (hadDeletedRecord ? 1 : 0));
            const bTotal = clsStudents.length > 0 ? clsStudents.filter(s => s.boardingType === 'BOARDING').length : (rep.boardingTotal || 0);
            const absentRecs = rep.records.filter(r => r.status === 'ABSENT_EXCUSED' || r.status === 'ABSENT_UNEXCUSED');
            const absentCount = absentRecs.length;
            const bAbsent = absentRecs.filter(r => r.boardingType === 'BOARDING').length;
            rep.totalStudents = total;
            rep.absentCount = absentCount;
            rep.presentCount = Math.max(0, total - absentCount);
            rep.excusedAbsentCount = rep.records.filter(r => r.status === 'ABSENT_EXCUSED').length;
            rep.unexcusedAbsentCount = rep.records.filter(r => r.status === 'ABSENT_UNEXCUSED').length;
            rep.boardingTotal = bTotal;
            rep.boardingAbsent = bAbsent;
            rep.boardingPresent = Math.max(0, bTotal - bAbsent);
            rep.boardingMealsExpected = Math.max(0, bTotal - bAbsent);
            changed = true;
          }
        }
        if (changed) {
          this.saveReportsToLocalStorage(reps);
        }
      }
    } catch {
      // ignore
    }

    supabaseService.deleteStudentFromSupabase(studentId).catch(() => {});
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('thcs_banbo_students_changed'));
      window.dispatchEvent(new CustomEvent('thcs_banbo_reports_changed'));
      window.dispatchEvent(new CustomEvent('thcs_banbo_classes_changed'));
    }
  }

  private saveReportsToLocalStorage(reports: AttendanceReport[]): boolean {
    const compacted = reports.map(compactReportForStorage);
    sharedReportsCache = compacted;
    return safeLocalStorageSet(STORAGE_KEYS.REPORTS, JSON.stringify(compacted));
  }

  // ATTENDANCE REPORTS
  public getReports(): AttendanceReport[] {
    this.init();
    try {
      const raw = localStorage.getItem(STORAGE_KEYS.REPORTS);
      const parsed: AttendanceReport[] = raw ? JSON.parse(raw) : [];
      let reports: AttendanceReport[] = Array.isArray(parsed) ? parsed : [];
      if (reports.length === 0 && sharedReportsCache && sharedReportsCache.length > 0) {
        reports = sharedReportsCache;
      } else if (sharedReportsCache && sharedReportsCache.length > 0) {
        // Hợp nhất cache trong RAM nếu lần ghi localStorage gần nhất bị giới hạn dung lượng
        const merged = new Map<string, AttendanceReport>();
        const keyOf = (r: AttendanceReport) =>
          `${r.date}_${normalizeClassKey(r.classId || r.className)}_${normalizeSession(r.session)}`;
        for (const r of reports) merged.set(keyOf(r), r);
        for (const cr of sharedReportsCache) {
          const k = keyOf(cr);
          const ex = merged.get(k);
          if (!ex || parseReportTimestamp(cr.updatedAt) >= parseReportTimestamp(ex.updatedAt)) {
            merged.set(k, cr);
          }
        }
        reports = Array.from(merged.values());
      }
      if (reports.length === 0) return [];

      const students = this.getStudents().filter(s => s.status === 'active' || !s.status);
      if (students.length === 0) return reports;

      const studentsByClass = new Map<string, Student[]>();
      for (const s of students) {
        const k1 = s.classId?.toLowerCase();
        const k2 = s.className?.toUpperCase();
        if (k1) {
          if (!studentsByClass.has(k1)) studentsByClass.set(k1, []);
          studentsByClass.get(k1)!.push(s);
        }
        if (k2 && k2 !== k1) {
          if (!studentsByClass.has(k2)) studentsByClass.set(k2, []);
          studentsByClass.get(k2)!.push(s);
        }
      }

      return reports.map(r => {
        const clsStudents = studentsByClass.get(r.classId?.toLowerCase()) ||
                            studentsByClass.get(r.className?.toUpperCase()) ||
                            [];
        if (clsStudents.length > 0 && r.totalStudents !== clsStudents.length) {
          const recs = r.records || [];
          const isExcused = (rec: AttendanceRecord) => String(rec.status || '').toUpperCase() === 'ABSENT_EXCUSED';
          const isUnexcused = (rec: AttendanceRecord) => {
            const st = String(rec.status || '').toUpperCase();
            return st === 'ABSENT_UNEXCUSED' || st === 'FULL_DAY_ABSENCE';
          };
          const isAbsent = (rec: AttendanceRecord) => isExcused(rec) || isUnexcused(rec);
          const excusedAbsentCount = recs.filter(isExcused).length;
          const unexcusedAbsentCount = recs.filter(isUnexcused).length;
          const absentCount = excusedAbsentCount + unexcusedAbsentCount;
          const bTotal = clsStudents.filter(s => s.boardingType === 'BOARDING').length;
          const bAbsent = recs.filter(rec => (rec.boardingType === 'BOARDING' || rec.studentType === 'boarding') && isAbsent(rec)).length;
          const nbTotal = clsStudents.length - bTotal;
          const nbAbsent = absentCount - bAbsent;

          return {
            ...r,
            totalStudents: clsStudents.length,
            presentCount: Math.max(0, clsStudents.length - absentCount),
            absentCount,
            excusedAbsentCount,
            unexcusedAbsentCount,
            lateCount: recs.filter(rec => String(rec.status || '').toUpperCase() === 'LATE').length,
            earlyLeaveCount: recs.filter(rec => String(rec.status || '').toUpperCase() === 'EARLY_LEAVE').length,
            boardingTotal: bTotal,
            boardingPresent: Math.max(0, bTotal - bAbsent),
            boardingAbsent: bAbsent,
            boardingMealsExpected: Math.max(0, bTotal - bAbsent),
            nonBoardingTotal: nbTotal,
            nonBoardingPresent: Math.max(0, nbTotal - nbAbsent),
            nonBoardingAbsent: nbAbsent,
            dayTotal: nbTotal,
            dayPresent: Math.max(0, nbTotal - nbAbsent),
            dayAbsent: nbAbsent,
          };
        }
        return r;
      });
    } catch {
      return sharedReportsCache || [];
    }
  }

  public getReportByDateAndClass(
    date: string,
    classId: string,
    session: SessionType = 'MORNING'
  ): AttendanceReport | undefined {
    const reports = this.getReports();
    const norm = normalizeSession(session);
    const classKey = normalizeClassKey(classId);
    return reports.find(
      r =>
        r.date === date &&
        (r.classId === classId ||
          r.className === classId ||
          normalizeClassKey(r.classId) === classKey ||
          normalizeClassKey(r.className) === classKey) &&
        normalizeSession(r.session) === norm
    );
  }

  public getReportsByDate(date: string, session?: SessionType): AttendanceReport[] {
    const reports = this.getReports().filter(r => r.date === date);
    if (session && session !== 'full_day' && session !== 'FULL_DAY') {
      const norm = normalizeSession(session);
      return reports.filter(r => normalizeSession(r.session) === norm);
    }
    return reports;
  }

  private persistReportLocal(report: AttendanceReport): { report: AttendanceReport; localSaved: boolean } {
    const reports = this.getReports();
    const targetSession = normalizeSession(report.session);
    const targetClassKey = normalizeClassKey(report.classId || report.className);
    const isoNow = new Date().toISOString();
    const normalizedUpdatedAt =
      report.updatedAt && /^\d{4}-\d{2}-\d{2}T.*(Z|[+-]\d{2}:?\d{2})$/i.test(report.updatedAt)
        ? report.updatedAt
        : isoNow;

    const normalizedReport: AttendanceReport = compactReportForStorage({
      ...report,
      session: targetSession,
      updatedAt: normalizedUpdatedAt,
      records: (report.records || []).map(rec => ({
        ...rec,
        session: targetSession,
      })),
    });

    const idx = reports.findIndex(
      r =>
        r.date === normalizedReport.date &&
        normalizeClassKey(r.classId || r.className) === targetClassKey &&
        normalizeSession(r.session) === targetSession
    );

    if (idx >= 0) {
      reports[idx] = normalizedReport;
    } else {
      reports.push(normalizedReport);
    }
    const localSaved = this.saveReportsToLocalStorage(reports);
    try {
      this.triggerAttendanceAutoSave(
        normalizedReport.date,
        targetSession,
        normalizedReport.approvedBy || normalizedReport.submittedBy || normalizedReport.teacherName
      );
    } catch {
      // Không để lỗi tổng hợp phụ làm gián đoạn việc gửi báo cáo lớp
    }
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('thcs_banbo_reports_changed'));
    }
    return { report: normalizedReport, localSaved };
  }

  public saveReport(report: AttendanceReport) {
    const { report: normalizedReport } = this.persistReportLocal(report);
    // Đồng bộ tức thời lên Supabase và Server backend ở chế độ nền
    supabaseService.saveReportToSupabase(normalizedReport).catch(() => {});
    this.postToServer('/api/reports/attendance-sync', { report: normalizedReport });
  }

  public async saveReportAsync(
    report: AttendanceReport
  ): Promise<{ success: boolean; remoteSynced: boolean; serverSynced: boolean; localSaved?: boolean; error?: string }> {
    let normalizedReport: AttendanceReport;
    let localSaved = false;
    try {
      const persisted = this.persistReportLocal(report);
      normalizedReport = persisted.report;
      localSaved = persisted.localSaved;
    } catch (localErr: any) {
      console.warn('[Storage] Lỗi lưu cục bộ, vẫn tiếp tục gửi lên máy chủ:', localErr);
      const targetSession = normalizeSession(report.session);
      normalizedReport = compactReportForStorage({
        ...report,
        session: targetSession,
        updatedAt: report.updatedAt || new Date().toISOString(),
        records: (report.records || []).map(rec => ({
          ...rec,
          session: targetSession,
        })),
      });
    }

    const [supaRes, serverSynced] = await Promise.all([
      supabaseService.saveReportToSupabase(normalizedReport),
      this.postToServer('/api/reports/attendance-sync', { report: normalizedReport }),
    ]);

    const anySaved = localSaved || supaRes.success || serverSynced;
    return {
      success: anySaved,
      remoteSynced: supaRes.success,
      serverSynced,
      localSaved,
      error: supaRes.error,
    };
  }

  private applyApproveLocal(
    reportId: string,
    approvedBy: string
  ): AttendanceReport | null {
    const reports = this.getReports();
    const report = reports.find(r => r.id === reportId);
    if (!report) return null;

    const displayTs = `${getVietnamDateString()} ${getVietnamTimeString()}`;
    const isoNow = new Date().toISOString();

    report.status = 'APPROVED';
    report.approvedAt = displayTs;
    report.approvedBy = approvedBy;
    report.updatedAt = isoNow;

    this.saveReportsToLocalStorage(reports);

    const teacherUser = this.getUsers().find(
      u =>
        normalizeClassKey(u.assignedClassId || u.assignedClassName) ===
        normalizeClassKey(report.classId || report.className)
    );
    const recipientId = teacherUser?.id || report.teacherId || 'gvcn';

    notificationService.createNotification({
      recipientUserId: recipientId,
      recipientRole: 'teacher_gvcn',
      type: 'ATTENDANCE_APPROVED',
      priority: 'NORMAL',
      title: 'BÁO CÁO ĐÃ ĐƯỢC DUYỆT',
      message: `Báo cáo sĩ số Lớp ${report.className} ngày ${report.date} đã được duyệt hoàn tất.`,
      classId: report.classId,
      className: report.className,
      reportId: report.id,
      date: report.date,
      session: report.session,
      actionUrl: 'teacher_history',
      createdBy: approvedBy,
      deduplicationKey: `${report.date}_${report.classId}_${report.session}_APPROVED`,
    });

    this.addAuditLog(
      approvedBy,
      `Duyệt báo cáo sĩ số Lớp ${report.className} ngày ${report.date} (Có mặt: ${report.presentCount}/${report.totalStudents})`,
      'attendance',
      'DUYỆT BÁO CÁO'
    );
    this.triggerAttendanceAutoSave(report.date, report.session, approvedBy);
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('thcs_banbo_reports_changed'));
    }
    return report;
  }

  // APPROVAL WORKFLOW METHODS (Section L, M, N, O, V)
  public approveReport(reportId: string, approvedBy: string): boolean {
    const report = this.applyApproveLocal(reportId, approvedBy);
    if (!report) return false;
    supabaseService.saveReportToSupabase(report).catch(() => {});
    this.postToServer('/api/reports/attendance-sync', { report });
    return true;
  }

  public async approveReportAsync(
    reportId: string,
    approvedBy: string
  ): Promise<{ success: boolean; remoteSynced: boolean; error?: string }> {
    const report = this.applyApproveLocal(reportId, approvedBy);
    if (!report) return { success: false, remoteSynced: false, error: 'Không tìm thấy báo cáo.' };
    const [supaRes] = await Promise.all([
      supabaseService.saveReportToSupabase(report),
      this.postToServer('/api/reports/attendance-sync', { report }),
    ]);
    return { success: true, remoteSynced: supaRes.success, error: supaRes.error };
  }

  private applyBatchApproveLocal(
    reportIds: string[],
    approvedBy: string
  ): AttendanceReport[] {
    const reports = this.getReports();
    const displayTs = `${getVietnamDateString()} ${getVietnamTimeString()}`;
    const isoNow = new Date().toISOString();

    const approvedReports: AttendanceReport[] = [];
    const approvedClassNames: string[] = [];
    const allUsers = this.getUsers();

    reports.forEach(r => {
      if (
        reportIds.includes(r.id) &&
        (r.status === 'PENDING_APPROVAL' || (r.status as string) === 'submitted')
      ) {
        r.status = 'APPROVED';
        r.approvedAt = displayTs;
        r.approvedBy = approvedBy;
        r.updatedAt = isoNow;
        approvedReports.push(r);
        approvedClassNames.push(r.className);

        const teacherUser = allUsers.find(
          u =>
            normalizeClassKey(u.assignedClassId || u.assignedClassName) ===
            normalizeClassKey(r.classId || r.className)
        );
        notificationService.createNotification({
          recipientUserId: teacherUser?.id || r.teacherId || 'gvcn',
          recipientRole: 'teacher_gvcn',
          type: 'ATTENDANCE_APPROVED',
          priority: 'NORMAL',
          title: 'BÁO CÁO ĐÃ ĐƯỢC DUYỆT',
          message: `Báo cáo sĩ số Lớp ${r.className} ngày ${r.date} đã được duyệt hoàn tất.`,
          classId: r.classId,
          className: r.className,
          reportId: r.id,
          date: r.date,
          session: r.session,
          actionUrl: 'teacher_history',
          createdBy: approvedBy,
          deduplicationKey: `${r.date}_${r.classId}_${r.session}_APPROVED`,
        });
      }
    });

    if (approvedReports.length > 0) {
      this.saveReportsToLocalStorage(reports);

      this.addAuditLog(
        approvedBy,
        `Duyệt nhanh hàng loạt ${approvedReports.length} lớp: ${approvedClassNames.join(', ')}`,
        'attendance',
        'DUYỆT HÀNG LOẠT'
      );
      const uniqueDateSessions = new Map<string, { date: string; session: SessionType }>();
      approvedReports.forEach(r => {
        const ns = normalizeSession(r.session);
        uniqueDateSessions.set(`${r.date}_${ns}`, { date: r.date, session: ns });
      });
      uniqueDateSessions.forEach(({ date, session }) => {
        this.triggerAttendanceAutoSave(date, session, approvedBy);
      });
      if (typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent('thcs_banbo_reports_changed'));
      }
    }
    return approvedReports;
  }

  public batchApproveReports(reportIds: string[], approvedBy: string): number {
    const approvedReports = this.applyBatchApproveLocal(reportIds, approvedBy);
    if (approvedReports.length > 0) {
      approvedReports.forEach(r => supabaseService.saveReportToSupabase(r).catch(() => {}));
      this.postToServer('/api/reports/attendance-sync', { reports: approvedReports });
    }
    return approvedReports.length;
  }

  public async batchApproveReportsAsync(
    reportIds: string[],
    approvedBy: string
  ): Promise<{ count: number; remoteSynced: boolean; error?: string }> {
    const approvedReports = this.applyBatchApproveLocal(reportIds, approvedBy);
    if (approvedReports.length === 0) {
      return { count: 0, remoteSynced: true };
    }
    const [supaResults] = await Promise.all([
      Promise.all(approvedReports.map(r => supabaseService.saveReportToSupabase(r))),
      this.postToServer('/api/reports/attendance-sync', { reports: approvedReports }),
    ]);
    const failed = supaResults.find(res => !res.success);
    return {
      count: approvedReports.length,
      remoteSynced: !failed,
      error: failed?.error,
    };
  }

  private applyRequestRevisionLocal(
    reportId: string,
    reason: string,
    requestedBy: string
  ): AttendanceReport | null {
    const reports = this.getReports();
    const report = reports.find(r => r.id === reportId);
    if (!report) return null;

    const displayTs = `${getVietnamDateString()} ${getVietnamTimeString()}`;
    const isoNow = new Date().toISOString();

    const currentHistory = report.revisionHistory || [];
    currentHistory.push({
      timestamp: displayTs,
      requestedBy,
      reason,
      notes: report.notes,
    });

    report.status = 'REVISION_REQUIRED';
    report.revisionReason = reason;
    report.revisionRequestedAt = displayTs;
    report.revisionCount = (report.revisionCount || 0) + 1;
    report.revisionHistory = currentHistory;
    report.updatedAt = isoNow;

    this.saveReportsToLocalStorage(reports);

    const teacherUser = this.getUsers().find(
      u =>
        normalizeClassKey(u.assignedClassId || u.assignedClassName) ===
        normalizeClassKey(report.classId || report.className)
    );
    const recipientId = teacherUser?.id || report.teacherId || 'gvcn';

    notificationService.createNotification({
      recipientUserId: recipientId,
      recipientRole: 'teacher_gvcn',
      type: 'ATTENDANCE_REVISION_REQUIRED',
      priority: 'HIGH',
      title: 'BÁO CÁO CẦN CHỈNH SỬA',
      message: `Báo cáo sĩ số Lớp ${report.className} ngày ${report.date} cần được chỉnh sửa. Nội dung yêu cầu: ${reason}`,
      classId: report.classId,
      className: report.className,
      reportId: report.id,
      date: report.date,
      session: report.session,
      actionUrl: 'attendance_report',
      createdBy: requestedBy,
      deduplicationKey: `${report.date}_${report.classId}_${report.session}_REV_${report.revisionCount}`,
      metadata: {
        revisionReason: reason,
      },
    });

    this.addAuditLog(
      requestedBy,
      `Yêu cầu GVCN Lớp ${report.className} chỉnh sửa báo cáo: "${reason}"`,
      'attendance',
      'YÊU CẦU CHỈNH SỬA'
    );
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('thcs_banbo_reports_changed'));
    }
    return report;
  }

  public requestRevision(reportId: string, reason: string, requestedBy: string): boolean {
    const report = this.applyRequestRevisionLocal(reportId, reason, requestedBy);
    if (!report) return false;
    supabaseService.saveReportToSupabase(report).catch(() => {});
    this.postToServer('/api/reports/attendance-sync', { report });
    return true;
  }

  public async requestRevisionAsync(
    reportId: string,
    reason: string,
    requestedBy: string
  ): Promise<{ success: boolean; remoteSynced: boolean; error?: string }> {
    const report = this.applyRequestRevisionLocal(reportId, reason, requestedBy);
    if (!report) return { success: false, remoteSynced: false, error: 'Không tìm thấy báo cáo.' };
    const [supaRes] = await Promise.all([
      supabaseService.saveReportToSupabase(report),
      this.postToServer('/api/reports/attendance-sync', { report }),
    ]);
    return { success: true, remoteSynced: supaRes.success, error: supaRes.error };
  }

  private applyUnlockLocal(
    reportId: string,
    reason: string,
    unlockedBy: string
  ): AttendanceReport | null {
    const reports = this.getReports();
    const report = reports.find(r => r.id === reportId);
    if (!report) return null;

    const displayTs = `${getVietnamDateString()} ${getVietnamTimeString()}`;
    const isoNow = new Date().toISOString();

    report.status = 'PENDING_APPROVAL';
    report.unlockReason = reason;
    report.unlockedBy = unlockedBy;
    report.unlockedAt = displayTs;
    report.lockedAt = undefined;
    report.lockedBy = undefined;
    report.updatedAt = isoNow;

    this.saveReportsToLocalStorage(reports);
    this.addAuditLog(
      unlockedBy,
      `Mở khóa báo cáo Lớp ${report.className} với lí do: "${reason}"`,
      'attendance',
      'MỞ KHÓA BÁO CÁO'
    );
    this.triggerAttendanceAutoSave(report.date, report.session, unlockedBy);
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('thcs_banbo_reports_changed'));
    }
    return report;
  }

  public unlockReport(reportId: string, reason: string, unlockedBy: string): boolean {
    const report = this.applyUnlockLocal(reportId, reason, unlockedBy);
    if (!report) return false;
    supabaseService.saveReportToSupabase(report).catch(() => {});
    this.postToServer('/api/reports/attendance-sync', { report });
    return true;
  }

  public async unlockReportAsync(
    reportId: string,
    reason: string,
    unlockedBy: string
  ): Promise<{ success: boolean; remoteSynced: boolean; error?: string }> {
    const report = this.applyUnlockLocal(reportId, reason, unlockedBy);
    if (!report) return { success: false, remoteSynced: false, error: 'Không tìm thấy báo cáo.' };
    const [supaRes] = await Promise.all([
      supabaseService.saveReportToSupabase(report),
      this.postToServer('/api/reports/attendance-sync', { report }),
    ]);
    return { success: true, remoteSynced: supaRes.success, error: supaRes.error };
  }

  // LOCK/FINALIZE ALL REPORTS (Section R, S, XLVII, XLVIII)
  public lockAllReportsForDate(date: string, session: SessionType = 'MORNING', lockedBy: string) {
    const reports = this.getReports();
    const norm = normalizeSession(session);
    const displayTs = `${getVietnamDateString()} ${getVietnamTimeString()}`;
    const isoNow = new Date().toISOString();

    const lockedReports: AttendanceReport[] = [];
    reports.forEach(r => {
      if (r.date === date && normalizeSession(r.session) === norm && r.status === 'APPROVED') {
        r.status = 'LOCKED';
        r.lockedAt = displayTs;
        r.lockedBy = lockedBy;
        r.updatedAt = isoNow;
        lockedReports.push(r);
      }
    });

    this.saveReportsToLocalStorage(reports);
    lockedReports.forEach(r => supabaseService.saveReportToSupabase(r).catch(() => {}));
    if (lockedReports.length > 0) {
      this.postToServer('/api/reports/attendance-sync', { reports: lockedReports });
    }

    const sessionText = getSessionDisplayName(norm);
    this.addAuditLog(
      lockedBy,
      `Chốt khóa dữ liệu sĩ số toàn trường ngày ${date} (${sessionText})`,
      'report',
      'CHỐT SĨ SỐ TOÀN TRƯỜNG',
      'admin_tpt',
      norm
    );
    this.triggerAttendanceAutoSave(date, norm, lockedBy);
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('thcs_banbo_reports_changed'));
    }
  }

  private async postToServer(url: string, body: any): Promise<boolean> {
    if (typeof fetch === 'undefined') return false;
    try {
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      return res.ok;
    } catch {
      return false;
    }
  }

  private deleteFromServer(url: string) {
    if (typeof fetch === 'undefined') return;
    fetch(url, { method: 'DELETE' }).catch(() => {});
  }

  // OFFICIAL DAILY REPORT (Section XLVI)
  public saveDailyOfficialReport(report: SchoolDailyReport, options?: { silent?: boolean }) {
    try {
      const raw = localStorage.getItem(STORAGE_KEYS.DAILY_OFFICIAL_REPORTS);
      const list: SchoolDailyReport[] = raw ? JSON.parse(raw) : [];
      const targetSession = normalizeSession(report.session);
      const normalizedReport: SchoolDailyReport = {
        ...report,
        id: report.id || `daily_${report.date}_${targetSession}`,
        session: targetSession,
      };
      const idx = list.findIndex(
        r => r.date === normalizedReport.date && normalizeSession(r.session) === targetSession
      );
      if (idx >= 0) {
        list[idx] = normalizedReport;
      } else {
        list.push(normalizedReport);
      }
      safeLocalStorageSet(STORAGE_KEYS.DAILY_OFFICIAL_REPORTS, JSON.stringify(list));

      // Đồng bộ bền vững lên server JSON & Supabase
      this.postToServer('/api/reports/daily-official', normalizedReport);
      supabaseService.saveDailyOfficialReportToSupabase(normalizedReport);

      if (!options?.silent && typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent('thcs_banbo_reports_changed'));
      }
    } catch {
      // ignore
    }
  }

  public getDailyOfficialReport(date: string, session: SessionType = 'MORNING'): SchoolDailyReport | null {
    try {
      const raw = localStorage.getItem(STORAGE_KEYS.DAILY_OFFICIAL_REPORTS);
      const list: SchoolDailyReport[] = raw ? JSON.parse(raw) : [];
      const norm = normalizeSession(session);
      return list.find(r => r.date === date && normalizeSession(r.session) === norm) || null;
    } catch {
      return null;
    }
  }

  public getAllDailyOfficialReports(): SchoolDailyReport[] {
    try {
      const raw = localStorage.getItem(STORAGE_KEYS.DAILY_OFFICIAL_REPORTS);
      const list: SchoolDailyReport[] = raw ? JSON.parse(raw) : [];
      return list.sort((a, b) => b.date.localeCompare(a.date));
    } catch {
      return [];
    }
  }

  public deleteDailyOfficialReport(id: string): boolean {
    try {
      const list = this.getAllDailyOfficialReports();
      const filtered = list.filter(r => r.id !== id);
      if (filtered.length === list.length) return false;
      safeLocalStorageSet(STORAGE_KEYS.DAILY_OFFICIAL_REPORTS, JSON.stringify(filtered));
      this.deleteFromServer(`/api/reports/daily-official/${encodeURIComponent(id)}`);
      supabaseService.deleteDailyOfficialReportFromSupabase(id);
      if (typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent('thcs_banbo_reports_changed'));
      }
      return true;
    } catch {
      return false;
    }
  }

  // PERIOD REPORTS (TUẦN, THÁNG, HỌC KỲ, NĂM HỌC)
  public getPeriodReports(periodType?: SavedReportPeriodType): SavedPeriodReport[] {
    try {
      const raw = localStorage.getItem(STORAGE_KEYS.PERIOD_REPORTS);
      const list: SavedPeriodReport[] = raw ? JSON.parse(raw) : [];
      const sorted = [...list].sort((a, b) => (b.updatedAt || b.savedAt || '').localeCompare(a.updatedAt || a.savedAt || ''));
      if (periodType) {
        return sorted.filter(r => r.periodType === periodType);
      }
      return sorted;
    } catch {
      return [];
    }
  }

  public getPeriodReportByKey(periodKey: string): SavedPeriodReport | null {
    try {
      const list = this.getPeriodReports();
      return list.find(r => r.periodKey === periodKey) || null;
    } catch {
      return null;
    }
  }

  public savePeriodReport(report: SavedPeriodReport, options?: { silent?: boolean }) {
    try {
      const list = this.getPeriodReports();
      const normSession = normalizePeriodSession(report.session);
      const normalized: SavedPeriodReport = {
        ...report,
        session: normSession,
      };
      const idx = list.findIndex(r => r.id === normalized.id || r.periodKey === normalized.periodKey);
      if (idx >= 0) {
        list[idx] = normalized;
      } else {
        list.unshift(normalized);
      }
      safeLocalStorageSet(STORAGE_KEYS.PERIOD_REPORTS, JSON.stringify(list));

      // Đồng bộ bền vững lên Server backend & Supabase
      this.postToServer('/api/reports/period', normalized);
      supabaseService.savePeriodReportToSupabase(normalized);

      if (!options?.silent && typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent('thcs_banbo_reports_changed'));
      }
    } catch {
      // ignore
    }
  }

  public deletePeriodReport(id: string): boolean {
    try {
      const list = this.getPeriodReports();
      const filtered = list.filter(r => r.id !== id);
      if (filtered.length === list.length) return false;
      safeLocalStorageSet(STORAGE_KEYS.PERIOD_REPORTS, JSON.stringify(filtered));
      this.deleteFromServer(`/api/reports/period/${encodeURIComponent(id)}`);
      supabaseService.deletePeriodReportFromSupabase(id);
      if (typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent('thcs_banbo_reports_changed'));
      }
      return true;
    } catch {
      return false;
    }
  }

  // SESSION ATTENDANCE RATES (LƯU TỈ LỆ CHUYÊN CẦN TỪNG BUỔI)
  public getSessionAttendanceRates(): SessionAttendanceRateRecord[] {
    try {
      const raw = localStorage.getItem(STORAGE_KEYS.SESSION_RATES);
      const list: SessionAttendanceRateRecord[] = raw ? JSON.parse(raw) : [];
      return [...list].sort((a, b) => {
        if (b.date !== a.date) return b.date.localeCompare(a.date);
        // Trong cùng ngày: Buổi Chiều đứng trước hoặc Buổi Sáng đứng trước — sắp xếp Sáng -> Chiều
        return a.session === 'MORNING' ? -1 : 1;
      });
    } catch {
      return [];
    }
  }

  public getSessionAttendanceRate(date: string, session: SessionType = 'MORNING'): SessionAttendanceRateRecord | null {
    const norm = normalizeSession(session);
    return (
      this.getSessionAttendanceRates().find(
        r => r.date === date && normalizeSession(r.session) === norm
      ) || null
    );
  }

  public saveSessionAttendanceRate(
    record: SessionAttendanceRateRecord,
    options?: { silent?: boolean; skipServerSync?: boolean }
  ) {
    try {
      const norm = normalizeSession(record.session);
      const id = record.id || `rate_${record.date}_${norm}`;
      const normalized: SessionAttendanceRateRecord = {
        ...record,
        id,
        session: norm,
      };
      const list = this.getSessionAttendanceRates();
      const idx = list.findIndex(
        r => r.id === id || (r.date === normalized.date && normalizeSession(r.session) === norm)
      );
      if (idx >= 0) {
        list[idx] = normalized;
      } else {
        list.unshift(normalized);
      }
      safeLocalStorageSet(STORAGE_KEYS.SESSION_RATES, JSON.stringify(list));

      if (!options?.skipServerSync) {
        this.postToServer('/api/reports/session-rates', { record: normalized });
      }
      if (!options?.silent && typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent('thcs_banbo_reports_changed'));
      }
    } catch {
      // ignore
    }
  }

  public saveSessionAttendanceRatesBatch(
    records: SessionAttendanceRateRecord[],
    options?: { silent?: boolean }
  ) {
    try {
      if (!records || records.length === 0) return;
      const list = this.getSessionAttendanceRates();
      const map = new Map<string, SessionAttendanceRateRecord>();
      for (const item of list) {
        map.set(`${item.date}_${normalizeSession(item.session)}`, item);
      }
      const normalizedBatch: SessionAttendanceRateRecord[] = [];
      for (const rec of records) {
        const norm = normalizeSession(rec.session);
        const normalized: SessionAttendanceRateRecord = {
          ...rec,
          id: rec.id || `rate_${rec.date}_${norm}`,
          session: norm,
        };
        map.set(`${normalized.date}_${norm}`, normalized);
        normalizedBatch.push(normalized);
      }
      safeLocalStorageSet(STORAGE_KEYS.SESSION_RATES, JSON.stringify(Array.from(map.values())));
      this.postToServer('/api/reports/session-rates', { records: normalizedBatch });
      if (!options?.silent && typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent('thcs_banbo_reports_changed'));
      }
    } catch {
      // ignore
    }
  }

  public deleteSessionAttendanceRate(id: string): boolean {
    try {
      const list = this.getSessionAttendanceRates();
      const filtered = list.filter(r => r.id !== id);
      if (filtered.length === list.length) return false;
      safeLocalStorageSet(STORAGE_KEYS.SESSION_RATES, JSON.stringify(filtered));
      this.deleteFromServer(`/api/reports/session-rates/${encodeURIComponent(id)}`);
      if (typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent('thcs_banbo_reports_changed'));
      }
      return true;
    } catch {
      return false;
    }
  }

  /**
   * Đồng bộ hai chiều với Server Backend JSON Store (/api/reports/saved)
   * Đảm bảo các báo cáo Ngày, Tuần, Tháng, Học kỳ, Năm học đã lưu không bao giờ bị mất
   */
  public async syncFromServer(): Promise<void> {
    if (typeof fetch === 'undefined') return;
    try {
      const res = await fetch('/api/reports/saved');
      if (!res.ok) return;
      const data = await res.json();
      if (!data) return;

      let changed = false;

      // 1. Hợp nhất Daily Official Reports
      const serverDaily: SchoolDailyReport[] = Array.isArray(data.dailyOfficialReports) ? data.dailyOfficialReports : [];
      const localDaily = this.getAllDailyOfficialReports();
      const dailyMap = new Map<string, SchoolDailyReport>();
      for (const item of localDaily) {
        dailyMap.set(`${item.date}_${normalizeSession(item.session)}`, item);
      }
      for (const item of serverDaily) {
        const key = `${item.date}_${normalizeSession(item.session)}`;
        const existing = dailyMap.get(key);
        if (
          !existing ||
          (item.reportVersion || 1) > (existing.reportVersion || 1) ||
          (item.updatedAt || '') > (existing.updatedAt || '')
        ) {
          dailyMap.set(key, item);
          changed = true;
        }
      }
      const mergedDaily = Array.from(dailyMap.values());
      if (mergedDaily.length > 0) {
        safeLocalStorageSet(STORAGE_KEYS.DAILY_OFFICIAL_REPORTS, JSON.stringify(mergedDaily));
        // Đẩy ngược các báo cáo chỉ có ở local lên server
        const serverDailyKeys = new Set(serverDaily.map(d => `${d.date}_${normalizeSession(d.session)}`));
        for (const item of mergedDaily) {
          const k = `${item.date}_${normalizeSession(item.session)}`;
          const srv = serverDaily.find(d => `${d.date}_${normalizeSession(d.session)}` === k);
          if (!serverDailyKeys.has(k) || (srv && (item.reportVersion || 1) > (srv.reportVersion || 1))) {
            this.postToServer('/api/reports/daily-official', item);
          }
        }
      }

      // 2. Hợp nhất Period Reports (Tuần, Tháng, Học kỳ, Năm học)
      const serverPeriod: SavedPeriodReport[] = Array.isArray(data.periodReports) ? data.periodReports : [];
      const localPeriod = this.getPeriodReports();
      const periodMap = new Map<string, SavedPeriodReport>();
      for (const item of localPeriod) {
        periodMap.set(item.periodKey || item.id, item);
      }
      for (const item of serverPeriod) {
        const key = item.periodKey || item.id;
        const existing = periodMap.get(key);
        if (
          !existing ||
          (item.reportVersion || 1) > (existing.reportVersion || 1) ||
          (item.updatedAt || '') > (existing.updatedAt || '')
        ) {
          periodMap.set(key, item);
          changed = true;
        }
      }
      const mergedPeriod = Array.from(periodMap.values());
      if (mergedPeriod.length > 0) {
        safeLocalStorageSet(STORAGE_KEYS.PERIOD_REPORTS, JSON.stringify(mergedPeriod));
        for (const item of mergedPeriod) {
          const srv = serverPeriod.find(p => (p.periodKey || p.id) === (item.periodKey || item.id));
          if (!srv || (item.reportVersion || 1) > (srv.reportVersion || 1)) {
            this.postToServer('/api/reports/period', item);
          }
        }
      }

      // 3. Hợp nhất Attendance Reports (Nén gọn trước khi lưu localStorage)
      const serverAtt: AttendanceReport[] = Array.isArray(data.attendanceReports) ? data.attendanceReports : [];
      const localAtt = this.getReports();
      if (serverAtt.length > 0 || localAtt.length > 0) {
        const attMap = new Map<string, AttendanceReport>();
        const serverByKey = new Map<string, AttendanceReport>();
        const getKey = (r: AttendanceReport) =>
          `${r.date}_${normalizeClassKey(r.classId || r.className)}_${normalizeSession(r.session)}`;

        for (const r of serverAtt) {
          serverByKey.set(getKey(r), r);
        }
        for (const r of localAtt) {
          attMap.set(getKey(r), compactReportForStorage(r));
        }
        for (const r of serverAtt) {
          const k = getKey(r);
          const existing = attMap.get(k);
          if (!existing || parseReportTimestamp(r.updatedAt) > parseReportTimestamp(existing.updatedAt)) {
            attMap.set(k, compactReportForStorage(r));
            changed = true;
          }
        }
        const mergedAtt = Array.from(attMap.values());
        this.saveReportsToLocalStorage(mergedAtt);

        // Đẩy ngược các báo cáo mới hơn từ máy khách lên server để 2 chiều khớp nhau
        const toPushAtt = mergedAtt.filter(r => {
          const srv = serverByKey.get(getKey(r));
          return !srv || parseReportTimestamp(r.updatedAt) > parseReportTimestamp(srv.updatedAt);
        });
        if (toPushAtt.length > 0) {
          this.postToServer('/api/reports/attendance-sync', { reports: toPushAtt });
        }
      }

      // 4. Hợp nhất Session Attendance Rate Logs (Tỉ lệ chuyên cần từng buổi)
      const serverRates: SessionAttendanceRateRecord[] = Array.isArray(data.sessionRateLogs) ? data.sessionRateLogs : [];
      const localRates = this.getSessionAttendanceRates();
      const ratesMap = new Map<string, SessionAttendanceRateRecord>();
      for (const item of localRates) {
        ratesMap.set(`${item.date}_${normalizeSession(item.session)}`, item);
      }
      for (const item of serverRates) {
        const key = `${item.date}_${normalizeSession(item.session)}`;
        const existing = ratesMap.get(key);
        if (!existing || (item.updatedAt || '') > (existing.updatedAt || '')) {
          ratesMap.set(key, item);
          changed = true;
        }
      }
      const mergedRates = Array.from(ratesMap.values());
      if (mergedRates.length > 0) {
        safeLocalStorageSet(STORAGE_KEYS.SESSION_RATES, JSON.stringify(mergedRates));
        const toPush = mergedRates.filter(item => {
          const srv = serverRates.find(r => r.date === item.date && normalizeSession(r.session) === normalizeSession(item.session));
          return !srv || (item.updatedAt || '') > (srv.updatedAt || '');
        });
        if (toPush.length > 0) {
          this.postToServer('/api/reports/session-rates', { records: toPush });
        }
      }

      if (changed && typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent('thcs_banbo_reports_changed'));
      }
    } catch {
      // ignore
    }
  }

  // SETTINGS
  public getSettings(): SchoolSettings {
    this.init();
    try {
      const raw = localStorage.getItem(STORAGE_KEYS.SETTINGS);
      if (!raw) return DEFAULT_SETTINGS;
      const parsed = JSON.parse(raw);
      return {
        ...DEFAULT_SETTINGS,
        ...parsed,
        morningSchoolDaysWeekly: Array.isArray(parsed.morningSchoolDaysWeekly)
          ? parsed.morningSchoolDaysWeekly
          : DEFAULT_SETTINGS.morningSchoolDaysWeekly,
        afternoonSchoolDaysWeekly: Array.isArray(parsed.afternoonSchoolDaysWeekly)
          ? parsed.afternoonSchoolDaysWeekly
          : DEFAULT_SETTINGS.afternoonSchoolDaysWeekly,
      };
    } catch {
      return DEFAULT_SETTINGS;
    }
  }

  public saveSettings(settings: SchoolSettings) {
    safeLocalStorageSet(STORAGE_KEYS.SETTINGS, JSON.stringify(settings));
    window.dispatchEvent(new CustomEvent('thcs_banbo_settings_changed', { detail: settings }));
  }

  // AUDIT LOGS (Section XLIV: Audit log lưu session)
  public getAuditLogs(): AuditLog[] {
    this.init();
    try {
      const raw = localStorage.getItem(STORAGE_KEYS.LOGS);
      return raw ? JSON.parse(raw) : INITIAL_AUDIT_LOGS;
    } catch {
      return INITIAL_AUDIT_LOGS;
    }
  }

  public addAuditLog(
    userName: string,
    description: string,
    entity: AuditLog['entity'] = 'attendance',
    action: string = 'CẬP NHẬT',
    userRole: string = 'admin_tpt',
    session?: SessionType
  ) {
    const logs = this.getAuditLogs();
    const now = new Date();
    const pad = (n: number) => String(n).padStart(2, '0');
    const timestamp = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())} ${pad(now.getHours())}:${pad(now.getMinutes())}:${pad(now.getSeconds())}`;

    const newLog: AuditLog = {
      id: `log_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`,
      timestamp,
      userId: 'curr',
      userName,
      userRole,
      action,
      entity,
      entityId: `id_${Date.now()}`,
      description,
      session: session ? normalizeSession(session) : undefined,
    };

    logs.unshift(newLog);
    const trimmed = logs.slice(0, 200);
    safeLocalStorageSet(STORAGE_KEYS.LOGS, JSON.stringify(trimmed));
  }

  public saveAuditLog(log: AuditLog) {
    const logs = this.getAuditLogs();
    logs.unshift(log);
    const trimmed = logs.slice(0, 200);
    safeLocalStorageSet(STORAGE_KEYS.LOGS, JSON.stringify(trimmed));
  }

  // BACKUP & RESTORE
  public exportFullBackup(): string {
    const backupData = {
      appName: 'HỆ THỐNG QUẢN LÝ SĨ SỐ HỌC SINH TRƯỜNG THCS BẢN BO',
      exportedAt: new Date().toISOString(),
      schoolName: this.getSettings().schoolName,
      users: this.getUsers(),
      classes: this.getClasses(),
      students: this.getStudents(),
      reports: this.getReports(),
      dailyOfficialReports: this.getAllDailyOfficialReports(),
      periodReports: this.getPeriodReports(),
      sessionRateLogs: this.getSessionAttendanceRates(),
      settings: this.getSettings(),
      auditLogs: this.getAuditLogs(),
    };
    return JSON.stringify(backupData, null, 2);
  }

  public importFullBackup(jsonString: string): { success: boolean; message: string } {
    try {
      const parsed = JSON.parse(jsonString);
      if (!parsed.classes || !parsed.students) {
        return { success: false, message: 'Tệp sao lưu không đúng định dạng của Hệ thống THCS Bản Bo' };
      }

      if (parsed.users) safeLocalStorageSet(STORAGE_KEYS.USERS, JSON.stringify(parsed.users));
      if (parsed.classes) safeLocalStorageSet(STORAGE_KEYS.CLASSES, JSON.stringify(parsed.classes));
      if (parsed.students) safeLocalStorageSet(STORAGE_KEYS.STUDENTS, JSON.stringify(parsed.students));
      if (parsed.reports) {
        const compacted = Array.isArray(parsed.reports)
          ? parsed.reports.map((r: AttendanceReport) => compactReportForStorage(r))
          : [];
        this.saveReportsToLocalStorage(compacted);
      }
      if (parsed.dailyOfficialReports) {
        safeLocalStorageSet(STORAGE_KEYS.DAILY_OFFICIAL_REPORTS, JSON.stringify(parsed.dailyOfficialReports));
      }
      if (parsed.periodReports) {
        safeLocalStorageSet(STORAGE_KEYS.PERIOD_REPORTS, JSON.stringify(parsed.periodReports));
      }
      if (parsed.sessionRateLogs) {
        safeLocalStorageSet(STORAGE_KEYS.SESSION_RATES, JSON.stringify(parsed.sessionRateLogs));
      }
      if (parsed.settings) safeLocalStorageSet(STORAGE_KEYS.SETTINGS, JSON.stringify(parsed.settings));
      if (parsed.auditLogs) safeLocalStorageSet(STORAGE_KEYS.LOGS, JSON.stringify(parsed.auditLogs));

      safeLocalStorageSet(STORAGE_KEYS.LAST_BACKUP, new Date().toISOString());
      this.addAuditLog('QUẢN TRỊ VIÊN', 'Khôi phục hệ thống từ tệp sao lưu JSON', 'settings', 'KHÔI PHỤC');
      if (typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent('thcs_banbo_reports_changed'));
      }
      return { success: true, message: 'Khôi phục dữ liệu thành công!' };
    } catch (e) {
      return { success: false, message: `Lỗi đọc dữ liệu: ${(e as Error).message}` };
    }
  }

  public getLastBackupDate(): string | null {
    return localStorage.getItem(STORAGE_KEYS.LAST_BACKUP);
  }
}

export const storageService = new StorageService();
