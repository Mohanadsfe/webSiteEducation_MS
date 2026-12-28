import React, { useEffect, useMemo, useState } from 'react';
import {
  Container, Typography, Box, Paper, Stack, Button, TextField, Chip, Alert,
  CircularProgress, Divider, IconButton, Checkbox, FormControlLabel, Collapse,
  InputAdornment, ToggleButton, ToggleButtonGroup, Autocomplete, Dialog, DialogTitle,
  DialogContent, DialogActions
} from '@mui/material';
import {
  ArrowBack, Save, Delete, PersonAdd, Refresh, EventBusy,
  Search, AccessTime, CalendarMonth, Person, WhatsApp, Notifications, SwapHoriz
} from '@mui/icons-material';
import { useNavigate } from 'react-router-dom';
import { onAuthStateChanged } from 'firebase/auth';
import dayjs from 'dayjs';
import { auth } from '../../services/FirebaseService';
import UsersService from '../../services/UsersService';
import AppointmentsService, {
  parseAppointmentStart,
  slotConflicts,
  daysUntilExpiry,
  isCancelledAppointment,
  isCancellationPending,
} from '../../services/AppointmentsService';
import CancellationDecisionButtons from '../../components/common/CancellationDecisionButtons';
import BookingSettingsService, {
  DEFAULT_BOOKING_SETTINGS,
  buildSlotStartHours,
  blockedSlotKey,
  parseBlockedSlotKey,
  getHoursForDate,
} from '../../services/BookingSettingsService';
import {
  DEFAULT_SALAH_OFF_WORK,
  getPrayerTimesForDate,
  buildSalahOffWindows,
  clearPrayerMemoryCache,
  PRAYER_NAMES,
} from '../../services/PrayerTimesService';
import { isOwnerAdminEmail } from '../../constants/admin';
import { useLanguage } from '../../context/LanguageContext';
import NotificationService from '../../services/NotificationService';
import StudentBookingCounts from '../../components/common/StudentBookingCounts';
import { bookingStats } from '../../services/bookingStats';
import { notifyBookingCreated } from '../../services/BookingNotifyService';
import { sendStudentNotice, sendNoticeToAllStudents, noticeErrorText } from '../../services/SmsService';
import {
  buildStudentLectureReminderMessage,
  buildWhatsAppToPhone,
  buildBookingWhatsAppText,
} from '../../constants/payment';

const WEEKDAY_AR = ['أحد', 'إثنين', 'ثلاثاء', 'أربعاء', 'خميس', 'جمعة', 'سبت'];

function canManage(user, profile) {
  return isOwnerAdminEmail(user?.email || profile?.email) || profile?.role === 'teacher';
}

function studentLabel(s) {
  if (!s) return '';
  const name = `${s.firstName || ''} ${s.lastName || ''}`.trim() || s.displayName || '';
  return name ? `${name} — ${s.email || ''}` : (s.email || s.id);
}

function studentSearchText(s) {
  if (!s) return '';
  return [
    s.firstName,
    s.lastName,
    s.displayName,
    s.fullName,
    s.email,
    s.phoneNumber,
    s.phone,
    s.id,
  ].filter(Boolean).join(' ').toLowerCase();
}

function bookingMatchesStudent(booking, student) {
  if (!booking || !student) return false;
  if (booking.studentId && booking.studentId === student.id) return true;
  const email = String(student.email || '').trim().toLowerCase();
  return Boolean(email && String(booking.studentEmail || '').trim().toLowerCase() === email);
}

function bookingMatchesQuery(booking, q, students, selectedStudent) {
  if (selectedStudent) return bookingMatchesStudent(booking, selectedStudent);
  if (!q) return false;
  const student = students.find((s) => s.id === booking.studentId);
  const hay = [
    booking.studentName,
    booking.studentEmail,
    booking.studentPhone,
    studentSearchText(student),
    booking.date,
    booking.title,
    booking.note,
  ].filter(Boolean).join(' ').toLowerCase();
  return hay.includes(q) || q.split(/\s+/).every((tok) => hay.includes(tok));
}

export default function BookingManagePage() {
  const navigate = useNavigate();
  const { t } = useLanguage();
  const [allowed, setAllowed] = useState(false);
  const [isOwner, setIsOwner] = useState(false);
  const [loading, setLoading] = useState(true);
  const [savingHours, setSavingHours] = useState(false);
  const [error, setError] = useState('');
  const [ok, setOk] = useState('');
  const [noticeWarn, setNoticeWarn] = useState('');
  const [settings, setSettings] = useState({ ...DEFAULT_BOOKING_SETTINGS });
  const [bookings, setBookings] = useState([]);
  const [students, setStudents] = useState([]);
  const [filter, setFilter] = useState('');
  const [selectedStudent, setSelectedStudent] = useState(null);
  const [timeFilter, setTimeFilter] = useState('all');
  const [dayView, setDayView] = useState(''); // YYYY-MM-DD — start of a 3-month booking range
  const [panel, setPanel] = useState('');
  const [actorUid, setActorUid] = useState('');

  const [addForm, setAddForm] = useState({
    studentId: '',
    date: dayjs().format('YYYY-MM-DD'),
    time: '10:00',
    duration: 1,
    note: '',
  });
  const [blockDate, setBlockDate] = useState(dayjs().format('YYYY-MM-DD'));
  const [dateHoursDraft, setDateHoursDraft] = useState({ startHour: 9, endHour: 21 });
  const [salahPreview, setSalahPreview] = useState({ loading: false, windows: [], error: '' });
  const [reassignBooking, setReassignBooking] = useState(null);
  const [reassignStudent, setReassignStudent] = useState(null);
  const [smsStudent, setSmsStudent] = useState(null);
  const [smsText, setSmsText] = useState('');
  const [smsSending, setSmsSending] = useState(false);
  const [smsBookingId, setSmsBookingId] = useState('');

  const reload = async () => {
    const [s, list, st] = await Promise.all([
      BookingSettingsService.getSettings(),
      AppointmentsService.listAll().then(async (all) => {
        await AppointmentsService.purgeExpiredAppointments(all);
        // Legacy pending → confirmed (bookings no longer wait for owner accept)
        await Promise.all(
          all
            .filter((a) => {
              const stt = String(a.status || '').toLowerCase();
              if (stt === 'cancellation_pending') return false;
              return stt.includes('pending') || stt.includes('await');
            })
            .map(async (a) => {
              try {
                await AppointmentsService.updateBooking(a.id, {
                  status: 'confirmed',
                  confirmedAt: new Date(),
                  autoConfirmed: true,
                });
              } catch {
                /* ignore */
              }
            })
        );
        return AppointmentsService.listAll();
      }),
      UsersService.getAllStudents(),
    ]);
    setSettings(s);
    setBookings(
      list.slice().sort((a, b) => {
        const da = parseAppointmentStart(a)?.valueOf() || 0;
        const dbv = parseAppointmentStart(b)?.valueOf() || 0;
        return dbv - da;
      })
    );
    setStudents(st);
  };

  useEffect(() => {
    let unsubBookings = () => {};
    const unsubAuth = onAuthStateChanged(auth, async (user) => {
      unsubBookings();
      unsubBookings = () => {};
      if (!user) {
        navigate('/login');
        return;
      }
      setActorUid(user.uid);
      setIsOwner(isOwnerAdminEmail(user.email));
      const profile = await UsersService.getUser(user.uid);
      if (!canManage(user, profile)) {
        setAllowed(false);
        setLoading(false);
        return;
      }
      setAllowed(true);
      unsubBookings = AppointmentsService.subscribeAll(
        (list) => {
          setBookings(list.slice().sort((a, b) => {
            const da = parseAppointmentStart(a)?.valueOf() || 0;
            const dbv = parseAppointmentStart(b)?.valueOf() || 0;
            return dbv - da;
          }));
          setLoading(false);
        },
        (err) => {
          console.error(err);
          setError(err.message || 'فشل تحميل الحجوزات');
          setLoading(false);
        }
      );
      try {
        await reload();
      } catch (e) {
        setError(e.message || 'فشل التحميل');
      } finally {
        setLoading(false);
      }
    });
    return () => {
      unsubAuth();
      unsubBookings();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [navigate]);

  const activeBookings = useMemo(
    () => bookings.filter((b) => !isCancelledAppointment(b)),
    [bookings]
  );

  const pendingCancellations = useMemo(
    () => activeBookings.filter((b) => isCancellationPending(b)),
    [activeBookings]
  );

  const studentSearchActive = Boolean(selectedStudent || filter.trim());

  const matchedActiveBookings = useMemo(() => {
    const q = filter.trim().toLowerCase();
    if (!studentSearchActive) return [];
    return activeBookings.filter((b) => bookingMatchesQuery(b, q, students, selectedStudent));
  }, [activeBookings, filter, selectedStudent, studentSearchActive, students]);

  const studentRows = useMemo(() => {
    const q = filter.trim().toLowerCase();
    if (!studentSearchActive) return [];
    const map = new Map();
    const addRow = (key, name, booking) => {
      if (!map.has(key)) map.set(key, { key, name, list: [] });
      if (booking) map.get(key).list.push(booking);
    };

    if (selectedStudent) {
      addRow(
        selectedStudent.id,
        studentLabel(selectedStudent) || selectedStudent.id,
        null
      );
    } else {
      students
        .filter((s) => studentSearchText(s).includes(q) || q.split(/\s+/).every((tok) => studentSearchText(s).includes(tok)))
        .forEach((s) => addRow(s.id, studentLabel(s) || s.id, null));
    }

    bookings.forEach((booking) => {
      if (!bookingMatchesQuery(booking, q, students, selectedStudent)) return;
      const student = students.find((s) => s.id === booking.studentId);
      const key = selectedStudent
        ? selectedStudent.id
        : (booking.studentId || booking.studentEmail || booking.id);
      const name = (student && studentLabel(student))
        || booking.studentName
        || booking.studentEmail
        || key;
      addRow(key, name, booking);
    });
    return [...map.values()];
  }, [bookings, filter, selectedStudent, studentSearchActive, students]);

  const rangeEnd = useMemo(() => {
    if (!dayView) return '';
    return dayjs(dayView).add(3, 'month').format('YYYY-MM-DD');
  }, [dayView]);

  const filteredBookings = useMemo(() => {
    const now = dayjs();
    if (!studentSearchActive && !dayView) return [];

    let list = dayView
      ? activeBookings.filter((b) => {
        const start = parseAppointmentStart(b);
        if (!start) return false;
        const day = start.format('YYYY-MM-DD');
        return day >= dayView && day <= rangeEnd;
      })
      : matchedActiveBookings;

    if (dayView && studentSearchActive) {
      const q = filter.trim().toLowerCase();
      list = list.filter((b) => bookingMatchesQuery(b, q, students, selectedStudent));
    }

    list = list.slice().sort((a, b) => {
      const da = parseAppointmentStart(a)?.valueOf() || 0;
      const dbv = parseAppointmentStart(b)?.valueOf() || 0;
      return da - dbv;
    });

    if (dayView) return list;

    return list.filter((b) => {
      const start = parseAppointmentStart(b);
      const isPast = start && start.isBefore(now);
      if (timeFilter === 'upcoming' && isPast) return false;
      if (timeFilter === 'past' && !isPast) return false;
      return true;
    });
  }, [activeBookings, dayView, filter, matchedActiveBookings, rangeEnd, selectedStudent, studentSearchActive, students, timeFilter]);

  const searchCounts = useMemo(() => {
    const now = dayjs();
    let upcoming = 0;
    let past = 0;
    matchedActiveBookings.forEach((b) => {
      const start = parseAppointmentStart(b);
      if (start && start.isBefore(now)) past += 1;
      else upcoming += 1;
    });
    return { all: matchedActiveBookings.length, upcoming, past };
  }, [matchedActiveBookings]);

  const openDayView = (dateStr) => {
    if (!dateStr) return;
    setDayView(dateStr);
    setTimeFilter('all');
    const until = dayjs(dateStr).add(3, 'month').format('YYYY-MM-DD');
    setOk(t(
      `عرض كل الحجوزات من ${dateStr} حتى ${until}`,
      `מציג את כל ההזמנות מ-${dateStr} עד ${until}`
    ));
  };

  const clearDayView = () => {
    setDayView('');
    setTimeFilter('all');
  };

  const slotChoices = useMemo(() => {
    return buildSlotStartHours(settings, blockDate || addForm.date).map(
      (h) => `${String(h).padStart(2, '0')}:00`
    );
  }, [settings, blockDate, addForm.date]);

  const addFormSlotChoices = useMemo(() => {
    return buildSlotStartHours(settings, addForm.date).map(
      (h) => `${String(h).padStart(2, '0')}:00`
    );
  }, [settings, addForm.date]);

  const setWeekdayHours = (day, field, value) => {
    setSettings((s) => {
      const key = String(day);
      const prev = (s.dayHours && s.dayHours[key]) || {
        startHour: s.startHour,
        endHour: s.endHour,
      };
      return {
        ...s,
        dayHours: {
          ...(s.dayHours || {}),
          [key]: {
            ...prev,
            [field]: Number(value),
          },
        },
      };
    });
  };

  const applyDefaultToAllWeekdays = () => {
    setSettings((s) => {
      const dayHours = {};
      (s.workDays || []).forEach((d) => {
        dayHours[String(d)] = { startHour: s.startHour, endHour: s.endHour };
      });
      return { ...s, dayHours };
    });
    setOk(t('طُبّقت الساعات الافتراضية على كل أيام العمل', 'שעות ברירת המחדל הוחלו על כל ימי העבודה'));
  };

  const saveDateHoursOverride = async () => {
    if (!blockDate) return;
    const range = getHoursForDate(settings, blockDate);
    const dateHours = {
      ...(settings.dateHours || {}),
      [blockDate]: {
        startHour: Number(dateHoursDraft.startHour ?? range.startHour),
        endHour: Number(dateHoursDraft.endHour ?? range.endHour),
      },
    };
    await persistBlockSettings(
      { dateHours },
      t(`ساعات ${blockDate} حُفظت لهذا اليوم فقط`, `שעות ${blockDate} נשמרו ליום זה בלבד`)
    );
  };

  const clearDateHoursOverride = async () => {
    if (!blockDate) return;
    const dateHours = { ...(settings.dateHours || {}) };
    delete dateHours[blockDate];
    await persistBlockSettings(
      { dateHours },
      t(`أُزيل تخصيص ساعات ${blockDate}`, `הוסר שינוי השעות ל-${blockDate}`)
    );
  };

  const saveHours = async () => {
    setSavingHours(true);
    setError('');
    setOk('');
    try {
      const next = await BookingSettingsService.saveSettings(settings, actorUid);
      setSettings(next);
      setOk(t('تم الحفظ', 'נשמר'));
    } catch (e) {
      setError(e.message || t('فشل حفظ الساعات', 'שמירת השעות נכשלה'));
    } finally {
      setSavingHours(false);
    }
  };

  const toggleWorkDay = (day) => {
    setSettings((s) => {
      const has = s.workDays.includes(day);
      const workDays = has
        ? s.workDays.filter((d) => d !== day)
        : [...s.workDays, day].sort((a, b) => a - b);
      const dayHours = { ...(s.dayHours || {}) };
      const key = String(day);
      if (has) {
        delete dayHours[key];
      } else if (!dayHours[key]) {
        dayHours[key] = { startHour: s.startHour, endHour: s.endHour };
      }
      return { ...s, workDays, dayHours };
    });
  };

  // Keep date-hours draft in sync with selected calendar day
  useEffect(() => {
    if (!blockDate) return;
    const range = getHoursForDate(settings, blockDate);
    setDateHoursDraft({ startHour: range.startHour, endHour: range.endHour });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [blockDate, settings.dateHours, settings.dayHours, settings.startHour, settings.endHour]);

  // Keep add-booking time inside that day's work hours
  useEffect(() => {
    if (!addFormSlotChoices.length) return;
    if (!addFormSlotChoices.includes(addForm.time)) {
      setAddForm((f) => ({ ...f, time: addFormSlotChoices[0] }));
    }
  }, [addFormSlotChoices, addForm.time]);

  // Preview salah windows for selected day (auto from internet / cache)
  useEffect(() => {
    let cancelled = false;
    (async () => {
      const cfg = settings.salahOffWork || DEFAULT_SALAH_OFF_WORK;
      if (cfg.enabled === false || !blockDate) {
        setSalahPreview({ loading: false, windows: [], error: '' });
        return;
      }
      setSalahPreview((p) => ({ ...p, loading: true, error: '' }));
      try {
        const timings = await getPrayerTimesForDate(blockDate, cfg);
        if (cancelled) return;
        setSalahPreview({
          loading: false,
          windows: buildSalahOffWindows(blockDate, timings, cfg),
          error: '',
        });
      } catch (e) {
        if (!cancelled) {
          setSalahPreview({
            loading: false,
            windows: [],
            error: e.message || '',
          });
        }
      }
    })();
    return () => { cancelled = true; };
  }, [blockDate, settings.salahOffWork]);

  const persistBlockSettings = async (patch, okMsg) => {
    setSavingHours(true);
    setError('');
    try {
      const next = await BookingSettingsService.saveSettings({ ...settings, ...patch }, actorUid);
      setSettings(next);
      if (okMsg) setOk(okMsg);
    } catch (e) {
      setError(e.message || 'فشل');
    } finally {
      setSavingHours(false);
    }
  };

  const addBlockedDate = async () => {
    if (!blockDate) return;
    // Closing the whole day; clear per-hour blocks for that day (redundant)
    const blockedDates = [...new Set([...(settings.blockedDates || []), blockDate])];
    const blockedSlots = (settings.blockedSlots || []).filter(
      (k) => !String(k).startsWith(`${blockDate}|`)
    );
    await persistBlockSettings(
      { blockedDates, blockedSlots },
      t(`تم إغلاق يوم ${blockDate} بالكامل`, `היום ${blockDate} נחסם במלואו`)
    );
  };

  const removeBlockedDate = async (date) => {
    const blockedDates = (settings.blockedDates || []).filter((d) => d !== date);
    await persistBlockSettings(
      { blockedDates },
      t(`أُعيد فتح يوم ${date}`, `היום ${date} נפתח מחדש`)
    );
  };

  const toggleBlockedHour = async (time) => {
    if (!blockDate || !time) return;
    if ((settings.blockedDates || []).includes(blockDate)) {
      setError(t(
        'هذا اليوم مغلق بالكامل — أعد فتحه أولاً ثم أغلق ساعات محددة.',
        'היום חסום במלואו — פתחו אותו קודם ואז חסמו שעות.'
      ));
      return;
    }
    const key = blockedSlotKey(blockDate, time);
    const has = (settings.blockedSlots || []).includes(key);
    const blockedSlots = has
      ? (settings.blockedSlots || []).filter((k) => k !== key)
      : [...new Set([...(settings.blockedSlots || []), key])];
    await persistBlockSettings(
      { blockedSlots },
      has
        ? t(`فُتحت الساعة ${time} في ${blockDate}`, `השעה ${time} ב-${blockDate} נפתחה`)
        : t(`أُغلقت الساعة ${time} في ${blockDate}`, `השעה ${time} ב-${blockDate} נחסמה`)
    );
  };

  const removeBlockedSlot = async (key) => {
    const blockedSlots = (settings.blockedSlots || []).filter((k) => k !== key);
    await persistBlockSettings({ blockedSlots });
  };

  const blockAllHoursOnDay = async () => {
    if (!blockDate) return;
    const times = buildSlotStartHours(settings, blockDate).map(
      (h) => `${String(h).padStart(2, '0')}:00`
    );
    if ((settings.blockedDates || []).includes(blockDate)) {
      setOk(t('اليوم مغلق بالكامل مسبقاً', 'היום כבר חסום במלואו'));
      return;
    }
    const extra = times.map((time) => blockedSlotKey(blockDate, time));
    const blockedSlots = [...new Set([...(settings.blockedSlots || []), ...extra])];
    await persistBlockSettings(
      { blockedSlots },
      t(`أُغلقت كل ساعات ${blockDate}`, `כל שעות ${blockDate} נחסמו`)
    );
  };

  const deleteBooking = async (id) => {
    if (!window.confirm(t(
      'حذف هذا الحجز؟ ستعود الساعة متاحة في جدول الطلاب.',
      'למחוק הזמנה זו? השעה תחזור להיות פנויה בלוח.'
    ))) return;
    setError('');
    const prev = bookings;
    setBookings((list) => list.filter((b) => b.id !== id));
    try {
      await AppointmentsService.deleteBooking(id);
      setOk(t('تم الحذف — الساعة متاحة مجدداً في الجدول', 'נמחק — השעה פנויה שוב בלוח'));
    } catch (e) {
      console.error(e);
      setBookings(prev);
      setError(
        e?.code === 'permission-denied'
          || String(e?.message || '').includes('permission')
          ? t(
            'لا صلاحية حذف — سجّل بحساب المالك وانشر قواعد Firestore.',
            'אין הרשאת מחיקה — התחברו כבעלים ופרסמו את חוקי Firestore.'
          )
          : (e.message || t('فشل الحذف', 'המחיקה נכשלה'))
      );
    }
  };

  const addOwnerBooking = async () => {
    setError('');
    setOk('');
    const student = students.find((s) => s.id === addForm.studentId);
    if (!student) {
      setError(t('اختر طالباً محدداً من القائمة', 'בחרו תלמיד ספציפי מהרשימה'));
      return;
    }
    const start = dayjs(`${addForm.date}T${addForm.time}:00`);
    if (!start.isValid()) {
      setError(t('تاريخ/وقت غير صالح', 'תאריך/שעה לא תקינים'));
      return;
    }
    if (slotConflicts(start, Number(addForm.duration) || 1, bookings)) {
      setError(t('هذا الوقت متعارض مع حجز موجود', 'השעה מתנגשת עם הזמנה קיימת'));
      return;
    }

    try {
      const studentName = `${student.firstName || ''} ${student.lastName || ''}`.trim() || student.email;
      const studentPhone = student.phoneNumber || student.phone || '';
      const created = await AppointmentsService.createOwnerBooking({
        studentId: student.id,
        studentEmail: student.email || '',
        studentName,
        studentPhone,
        teacherEmail: 'mohanadsfe@gmail.com',
        teacherName: 'مهند صفي',
        teacherPhone: '0548010225',
        title: t('حجز من المالك', 'הזמנה מהבעלים'),
        date: start.format('YYYY-MM-DDTHH:mm:ss'),
        duration: Number(addForm.duration) || 1,
        hours: Number(addForm.duration) || 1,
        status: 'confirmed',
        note: addForm.note || '',
        source: 'owner_manage',
        bookedBy: 'owner',
        assignedByOwner: true,
      });

      try {
        await notifyBookingCreated(created.id);
      } catch (e) {
        console.warn('student assign notify', e);
        try {
          await NotificationService.notifyStudentOwnerAssignedBooking({
            id: created.id,
            studentName,
            studentEmail: student.email || '',
            studentPhone,
            date: start.format('YYYY-MM-DD HH:mm'),
            duration: Number(addForm.duration) || 1,
            note: addForm.note || '',
          });
        } catch (mailErr) {
          console.warn('student assign email', mailErr);
        }
      }

      const whenLabel = start.format('YYYY-MM-DD HH:mm');
      const hoursBooked = Number(addForm.duration) || 1;
      const studentText = buildBookingWhatsAppText({
        audience: 'student',
        studentName,
        date: whenLabel,
        duration: hoursBooked,
        note: addForm.note || '',
      });
      if (studentPhone) {
        window.open(buildWhatsAppToPhone(studentPhone, studentText), '_blank', 'noopener,noreferrer');
      }

      await reload();
      setOk(t(
        `تم حجز الموعد للطالب ${studentName} وإرسال إشعار`,
        `התור הוזמן לתלמיד ${studentName} ונשלחה הודעה`
      ));
    } catch (e) {
      setError(e.message || 'فشل الإضافة');
    }
  };

  const sendOneNotice = async (studentId, message, bookingId = '') => {
    const text = String(message || '').trim();
    if (!studentId) {
      setError(t('لا يوجد حساب لهذا الطالب', 'אין חשבון לתלמיד'));
      return;
    }
    if (!text) {
      setError(t('اكتب الرسالة', 'כתבו הודעה'));
      return;
    }
    if (bookingId) setSmsBookingId(bookingId);
    else setSmsSending(true);
    setError('');
    setNoticeWarn('');
    try {
      const result = await sendStudentNotice(studentId, text);
      const pushed = Number(result?.pushed || 0);
      const emailed = Number(result?.emailed || 0);
      if (emailed > 0) {
        setOk(t(
          `أُرسلت الرسالة إلى بريد الطالب${pushed > 0 ? `، ووصل الإشعار إلى ${pushed} جهاز` : ''}.`,
          `ההודעה נשלחה למייל של התלמיד${pushed > 0 ? `, וההתראה הגיעה ל-${pushed} מכשירים` : ''}.`
        ));
      } else if (Number(result?.skipped || 0) > 0) {
        setNoticeWarn(t(
          'هذا الطالب ألغى استلام الرسائل داخل الموقع، ولم يصل البريد.',
          'תלמיד זה ביטל את ההודעות באתר, והמייל לא הגיע.'
        ));
      } else if (pushed > 0) {
        setNoticeWarn(t(
          `وصل الإشعار إلى ${pushed} جهاز، ولم يصل البريد.`,
          `ההתראה הגיעה ל-${pushed} מכשירים, והמייל לא הגיע.`
        ));
      } else {
        setNoticeWarn(t(
          'حُفظت الرسالة داخل الموقع، ولم يصل البريد.',
          'ההודעה נשמרה באתר, והמייל לא הגיע.'
        ));
      }
      if (!bookingId) setSmsText('');
    } catch (e) {
      setError(noticeErrorText(e));
    } finally {
      setSmsSending(false);
      setSmsBookingId('');
    }
  };

  const sendAllNotices = async () => {
    const text = smsText.trim();
    if (!isOwner) return;
    if (!text) {
      setError(t('اكتب الرسالة', 'כתבו הודעה'));
      return;
    }
    if (!students.length) {
      setError(t('لا يوجد طلاب', 'אין תלמידים'));
      return;
    }
    const agreed = window.confirm(t(
      `إرسال هذه الرسالة إلى كل الطلاب (${students.length})؟`,
      `לשלוח הודעה זו לכל התלמידים (${students.length})?`
    ));
    if (!agreed) return;
    setSmsSending(true);
    setError('');
    setNoticeWarn('');
    try {
      const result = await sendNoticeToAllStudents(text);
      const pushed = Number(result?.pushed || 0);
      const sent = Number(result?.sent || 0);
      const emailed = Number(result?.emailed || 0);
      if (emailed > 0) {
        setOk(t(
          `أُرسل البريد إلى ${emailed} طالب، ووصل الإشعار إلى ${pushed} جهاز.`,
          `המייל נשלח ל-${emailed} תלמידים, וההתראה הגיעה ל-${pushed} מכשירים.`
        ));
      } else {
        setNoticeWarn(t(
          `حُفظ الإشعار لـ ${sent} طالب داخل الموقع، ولم يصل البريد.`,
          `ההתראה נשמרה באתר עבור ${sent} תלמידים, והמייל לא הגיע.`
        ));
      }
      setSmsText('');
    } catch (e) {
      setError(noticeErrorText(e));
    } finally {
      setSmsSending(false);
    }
  };

  const sendStudentReminderChannels = (booking, kind = 'day_before') => {
    const start = parseAppointmentStart(booking);
    const when = start ? start.format('YYYY-MM-DD HH:mm') : (booking.date || '');
    const msg = buildStudentLectureReminderMessage(
      { ...booking, date: when },
      kind
    );
    const phone = booking.studentPhone || '';
    if (!phone) {
      setError(t('لا يوجد رقم هاتف لهذا الطالب', 'אין מספר טלפון לתלמיד זה'));
      return;
    }
    window.open(buildWhatsAppToPhone(phone, msg), '_blank', 'noopener,noreferrer');
    setOk(t('فُتح واتساب لتذكير الطالب', 'WhatsApp נפתח לתזכורת לתלמיד'));
  };

  const confirmReassign = async () => {
    if (!reassignBooking || !reassignStudent) {
      setError(t('اختر طالباً', 'בחרו תלמיד'));
      return;
    }
    try {
      const studentName = `${reassignStudent.firstName || ''} ${reassignStudent.lastName || ''}`.trim()
        || reassignStudent.email;
      const studentPhone = reassignStudent.phoneNumber || reassignStudent.phone || '';
      await AppointmentsService.updateBooking(reassignBooking.id, {
        studentId: reassignStudent.id,
        studentEmail: reassignStudent.email || '',
        studentName,
        studentPhone,
        assignedByOwner: true,
        reassignedAt: new Date(),
      });
      const start = parseAppointmentStart(reassignBooking);
      const when = start ? start.format('YYYY-MM-DD HH:mm') : (reassignBooking.date || '');
      try {
        await NotificationService.notifyStudentOwnerAssignedBooking({
          studentName,
          studentEmail: reassignStudent.email || '',
          date: when,
          duration: reassignBooking.duration || reassignBooking.hours || 1,
          note: 'تم تحويل هذا الموعد إليك من المعلّم',
        });
      } catch {
        /* ignore */
      }
      if (studentPhone) {
        window.open(
          buildWhatsAppToPhone(
            studentPhone,
            `مرحباً ${studentName} 👋\nتم تحويل محاضرة إليك:\n📅 ${when}\nراجع «مواعيدي».\nمعهد المعرفة`
          ),
          '_blank',
          'noopener,noreferrer'
        );
      }
      setReassignBooking(null);
      setReassignStudent(null);
      await reload();
      setOk(t('تم تعيين الحجز للطالب المحدد', 'ההזמנה הועברה לתלמיד שנבחר'));
    } catch (e) {
      setError(e.message || 'فشل');
    }
  };

  if (loading) {
    return (
      <Container sx={{ py: 6, textAlign: 'center' }}>
        <CircularProgress />
      </Container>
    );
  }

  if (!allowed) {
    return (
      <Container sx={{ py: 6 }}>
        <Typography align="center">{t('غير مخوّل — للمالك فقط', 'אין הרשאה — לבעלים בלבד')}</Typography>
      </Container>
    );
  }

  return (
    <Box
      sx={{
        minHeight: '100vh',
        direction: 'rtl',
        background:
          'radial-gradient(900px 420px at 100% -10%, rgba(26,107,181,0.14), transparent 55%), linear-gradient(180deg, #eef4f8 0%, #ffffff 42%)',
        pb: 6,
      }}
    >
    <Container maxWidth="md" sx={{ py: 3 }}>
      <Stack direction="row" spacing={1} sx={{ mb: 2 }} flexWrap="wrap" useFlexGap>
        <Button startIcon={<ArrowBack />} onClick={() => navigate('/')} sx={{ fontWeight: 800 }}>
          {t('العودة', 'חזרה')}
        </Button>
        <Button variant="outlined" onClick={() => navigate('/my-bookings')} sx={{ fontWeight: 800 }}>
          {t('عرض مواعيد الطلاب', 'תצוגת תורים')}
        </Button>
        <Button
          variant="outlined"
          startIcon={<Refresh />}
          onClick={() => reload().catch((e) => setError(e.message))}
          sx={{ fontWeight: 800 }}
        >
          {t('تحديث', 'רענון')}
        </Button>
      </Stack>

      <Box
        sx={{
          p: { xs: 2, sm: 2.5 },
          mb: 2,
          borderRadius: 3.5,
          color: '#fff',
          background: 'linear-gradient(120deg, #0b3d5c 0%, #1a6bb5 55%, #1a9b8e 100%)',
          boxShadow: '0 16px 40px rgba(11, 61, 92, 0.18)',
        }}
      >
        <Typography variant="h5" sx={{ fontWeight: 900, mb: 0.5 }}>
          {t('إدارة الحجوزات', 'ניהול הזמנות')}
        </Typography>
        <Typography sx={{ fontWeight: 700, opacity: 0.92 }}>
          {t('ابحث عن أي طالب لعرض كل حجوزاته وعدّادها. باقي الإعدادات مخفية حتى تفتحها.', 'חפשו כל תלמיד כדי לראות את כל ההזמנות והמונה. שאר ההגדרות מוסתרות עד שתפתחו אותן.')}
        </Typography>
      </Box>

      <Stack direction="row" spacing={1} sx={{ mb: 2 }} flexWrap="wrap" useFlexGap>
        <Button
          variant={panel === 'hours' ? 'contained' : 'outlined'}
          onClick={() => setPanel((v) => (v === 'hours' ? '' : 'hours'))}
          sx={{ fontWeight: 800, borderRadius: 2 }}
        >
          {t('إغلاق أيام وساعات', 'חסימת ימים ושעות')}
        </Button>
        <Button
          variant={panel === 'add' ? 'contained' : 'outlined'}
          onClick={() => setPanel((v) => (v === 'add' ? '' : 'add'))}
          sx={{ fontWeight: 800, borderRadius: 2 }}
        >
          {t('حجز لطالب', 'הזמנה לתלמיד')}
        </Button>
        {isOwner && (
          <Button
            variant={panel === 'notice' ? 'contained' : 'outlined'}
            onClick={() => setPanel((v) => (v === 'notice' ? '' : 'notice'))}
            sx={{ fontWeight: 800, borderRadius: 2 }}
          >
            {t('رسالة لكل الطلاب', 'הודעה לכל התלמידים')}
          </Button>
        )}
        <Button
          variant={panel === 'site' ? 'contained' : 'outlined'}
          onClick={() => setPanel((v) => (v === 'site' ? '' : 'site'))}
          sx={{ fontWeight: 800, borderRadius: 2 }}
        >
          {t('رسالة تظهر في الموقع', 'הודעה באתר')}
        </Button>
      </Stack>

      {error && (
        <Alert severity="error" sx={{ mb: 2, textAlign: 'right' }} onClose={() => setError('')}>
          {error}
        </Alert>
      )}
      {noticeWarn && (
        <Alert severity="warning" sx={{ mb: 2, textAlign: 'right' }} onClose={() => setNoticeWarn('')}>
          {noticeWarn}
        </Alert>
      )}
      {ok && (
        <Alert severity="success" sx={{ mb: 2, textAlign: 'right' }} onClose={() => setOk('')}>
          {ok}
        </Alert>
      )}

      {/* Working hours */}
      <Collapse in={panel === 'hours'} unmountOnExit>
      <Paper sx={{ p: 2.5, mb: 3, borderRadius: 3, border: '1px solid rgba(26,107,181,0.15)' }}>
        <Typography fontWeight={900} sx={{ mb: 0.5 }}>
          {t('ساعات العمل المتاحة للطلاب', 'שעות העבודה הפתוחות לתלמידים')}
        </Typography>
        <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
          {t(
            'يمكنك تعيين ساعات مختلفة لكل يوم من أيام الأسبوع.',
            'ניתן להגדיר שעות שונות לכל יום בשבוע.'
          )}
        </Typography>

        <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2} sx={{ mb: 2 }}>
          <TextField
            label={t('افتراضي من', 'ברירת מחדל מ-')}
            type="number"
            value={settings.startHour}
            onChange={(e) => setSettings((s) => ({ ...s, startHour: Number(e.target.value) }))}
            inputProps={{ min: 0, max: 23 }}
            sx={{ width: 140 }}
          />
          <TextField
            label={t('افتراضي إلى (غير شاملة)', 'ברירת מחדל עד (לא כולל)')}
            type="number"
            value={settings.endHour}
            onChange={(e) => setSettings((s) => ({ ...s, endHour: Number(e.target.value) }))}
            inputProps={{ min: 1, max: 24 }}
            sx={{ width: 200 }}
            helperText={t('يُستخدم إن لم تُضبط ساعات اليوم', 'משמש אם לא הוגדרו שעות ליום')}
          />
          <TextField
            label={t('أيام للأمام', 'ימים קדימה')}
            type="number"
            value={settings.daysAhead}
            onChange={(e) => setSettings((s) => ({ ...s, daysAhead: Number(e.target.value) }))}
            sx={{ width: 140 }}
          />
          <TextField
            label={t('حد ساعات الطالب/يوم (2)', 'מקס׳ שעות תלמיד/יום (2)')}
            type="number"
            value={settings.maxHoursPerDay}
            onChange={(e) => setSettings((s) => ({
              ...s,
              maxHoursPerDay: Math.min(2, Math.max(1, Number(e.target.value) || 2)),
            }))}
            inputProps={{ min: 1, max: 2 }}
            sx={{ width: 200 }}
          />
        </Stack>

        <Stack direction="row" spacing={1} alignItems="center" sx={{ mb: 1 }} flexWrap="wrap" useFlexGap>
          <Typography fontWeight={800}>
            {t('ساعات كل يوم', 'שעות לכל יום')}
          </Typography>
          <Button size="small" onClick={applyDefaultToAllWeekdays} sx={{ fontWeight: 800 }}>
            {t('تطبيق الافتراضي على الكل', 'החל ברירת מחדל על הכל')}
          </Button>
        </Stack>

        <Stack spacing={1.25} sx={{ mb: 2 }}>
          {WEEKDAY_AR.map((label, day) => {
            const open = settings.workDays.includes(day);
            const hours = (settings.dayHours && settings.dayHours[String(day)]) || {
              startHour: settings.startHour,
              endHour: settings.endHour,
            };
            return (
              <Box
                key={day}
                sx={{
                  display: 'grid',
                  gridTemplateColumns: { xs: '1fr', sm: '140px 1fr' },
                  gap: 1.25,
                  alignItems: 'center',
                  p: 1.25,
                  borderRadius: 2,
                  bgcolor: open ? 'rgba(26,107,181,0.06)' : 'rgba(0,0,0,0.03)',
                  border: '1px solid',
                  borderColor: open ? 'rgba(26,107,181,0.18)' : 'rgba(0,0,0,0.06)',
                  opacity: open ? 1 : 0.55,
                }}
              >
                <FormControlLabel
                  control={
                    <Checkbox
                      checked={open}
                      onChange={() => toggleWorkDay(day)}
                    />
                  }
                  label={<Typography fontWeight={800}>{label}</Typography>}
                  sx={{ m: 0 }}
                />
                <Stack direction="row" spacing={1.5} alignItems="center" flexWrap="wrap" useFlexGap>
                  <TextField
                    size="small"
                    label={t('من', 'מ-')}
                    type="number"
                    disabled={!open}
                    value={hours.startHour}
                    onChange={(e) => setWeekdayHours(day, 'startHour', e.target.value)}
                    inputProps={{ min: 0, max: 23 }}
                    sx={{ width: 100 }}
                  />
                  <TextField
                    size="small"
                    label={t('إلى', 'עד')}
                    type="number"
                    disabled={!open}
                    value={hours.endHour}
                    onChange={(e) => setWeekdayHours(day, 'endHour', e.target.value)}
                    inputProps={{ min: 1, max: 24 }}
                    sx={{ width: 100 }}
                  />
                  <Typography variant="caption" color="text.secondary" fontWeight={700}>
                    {open
                      ? t(
                        `${hours.startHour}:00 → ${Math.max(hours.endHour - 1, hours.startHour)}:00`,
                        `${hours.startHour}:00 → ${Math.max(hours.endHour - 1, hours.startHour)}:00`
                      )
                      : t('مغلق', 'סגור')}
                  </Typography>
                </Stack>
              </Box>
            );
          })}
        </Stack>

        <TextField
          label={t('ملاحظة للطلاب (عربي)', 'הערה לתלמידים (ערבית)')}
          value={settings.noteAr || ''}
          onChange={(e) => setSettings((s) => ({ ...s, noteAr: e.target.value }))}
          fullWidth
          sx={{ mb: 1.5 }}
        />

        <Button
          variant="contained"
          startIcon={savingHours ? <CircularProgress size={16} color="inherit" /> : <Save />}
          onClick={saveHours}
          disabled={savingHours}
          sx={{ fontWeight: 900 }}
        >
          {t('حفظ ساعات العمل', 'שמירת שעות עבודה')}
        </Button>

        <Divider sx={{ my: 2.5 }} />

        {/* Islamic salah off-work */}
        <Stack direction="row" spacing={1} alignItems="center" sx={{ mb: 0.5 }}>
          <AccessTime color="primary" />
          <Typography fontWeight={900}>
            {t('إيقاف الحجز وقت الصلاة (تلقائي من الإنترنت)', 'הפסקת הזמנות בזמן תפילה (אוטומטי מהאינטרנט)')}
          </Typography>
        </Stack>
        <Typography variant="body2" color="text.secondary" sx={{ mb: 1.5 }}>
          {t(
            'الموقع يحترم أوقات الصلاة ويحب أن يساعد الطالب: الساعة تبقى ظاهرة، وقبل الحجز رسالة لطيفة أن المعلّم يخرج للصلاة ~١٠ دقائق ثم يعود.',
            'האתר מכבד זמני תפילה ורוצה לעזור לתלמיד: השעה נשארת זמינה, ולפני ההזמנה הודעה נעימה שהמורה יוצא לתפילה כ־10 דק׳ ואז חוזר.'
          )}
        </Typography>

        <FormControlLabel
          control={
            <Checkbox
              checked={settings.salahOffWork?.enabled !== false}
              onChange={(e) => setSettings((s) => ({
                ...s,
                salahOffWork: {
                  ...(s.salahOffWork || DEFAULT_SALAH_OFF_WORK),
                  enabled: e.target.checked,
                },
              }))}
            />
          }
          label={<Typography fontWeight={800}>{t('تفعيل إيقاف الصلاة', 'הפעלת חסימת תפילה')}</Typography>}
          sx={{ mb: 1.5 }}
        />

        <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2} sx={{ mb: 1.5 }}>
          <TextField
            label={t('المدينة', 'עיר')}
            value={settings.salahOffWork?.city || ''}
            onChange={(e) => setSettings((s) => ({
              ...s,
              salahOffWork: { ...(s.salahOffWork || DEFAULT_SALAH_OFF_WORK), city: e.target.value },
            }))}
            fullWidth
          />
          <TextField
            label={t('البلد', 'מדינה')}
            value={settings.salahOffWork?.country || ''}
            onChange={(e) => setSettings((s) => ({
              ...s,
              salahOffWork: { ...(s.salahOffWork || DEFAULT_SALAH_OFF_WORK), country: e.target.value },
            }))}
            fullWidth
          />
          <TextField
            label={t('دقائق قبل', 'דק׳ לפני')}
            type="number"
            value={settings.salahOffWork?.minutesBefore ?? 5}
            onChange={(e) => setSettings((s) => ({
              ...s,
              salahOffWork: {
                ...(s.salahOffWork || DEFAULT_SALAH_OFF_WORK),
                minutesBefore: Number(e.target.value),
              },
            }))}
            inputProps={{ min: 0, max: 60 }}
            sx={{ minWidth: 120 }}
          />
          <TextField
            label={t('دقائق بعد', 'דק׳ אחרי')}
            type="number"
            value={settings.salahOffWork?.minutesAfter ?? 10}
            onChange={(e) => setSettings((s) => ({
              ...s,
              salahOffWork: {
                ...(s.salahOffWork || DEFAULT_SALAH_OFF_WORK),
                minutesAfter: Number(e.target.value),
              },
            }))}
            inputProps={{ min: 0, max: 60 }}
            sx={{ minWidth: 120 }}
          />
        </Stack>

        <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap sx={{ mb: 1.5 }}>
          {PRAYER_NAMES.map((name) => {
            const on = (settings.salahOffWork?.prayers || PRAYER_NAMES).includes(name);
            return (
              <Chip
                key={name}
                clickable
                color={on ? 'primary' : 'default'}
                variant={on ? 'filled' : 'outlined'}
                label={name}
                onClick={() => {
                  setSettings((s) => {
                    const cur = s.salahOffWork || DEFAULT_SALAH_OFF_WORK;
                    const list = new Set(cur.prayers || PRAYER_NAMES);
                    if (list.has(name)) list.delete(name);
                    else list.add(name);
                    return {
                      ...s,
                      salahOffWork: { ...cur, prayers: [...list] },
                    };
                  });
                }}
                sx={{ fontWeight: 800 }}
              />
            );
          })}
        </Stack>

        <Box
          sx={{
            mb: 1.5,
            p: 1.75,
            borderRadius: 2.5,
            bgcolor: 'rgba(232,163,23,0.1)',
            border: '1px solid rgba(232,163,23,0.35)',
          }}
        >
          <FormControlLabel
            control={
              <Checkbox
                checked={settings.salahOffWork?.fridayCloseEnabled !== false}
                onChange={(e) => setSettings((s) => ({
                  ...s,
                  salahOffWork: {
                    ...(s.salahOffWork || DEFAULT_SALAH_OFF_WORK),
                    fridayCloseEnabled: e.target.checked,
                  },
                }))}
              />
            }
            label={(
              <Typography fontWeight={800}>
                {t(
                  'الجمعة: إغلاق ساعات صلاة الجمعة بالكامل (لا حجز)',
                  'שישי: סגירת שעות תפילת יום שישי לגמרי (אין הזמנה)'
                )}
              </Typography>
            )}
          />
          <Stack direction="row" spacing={1.5} sx={{ mt: 1 }} flexWrap="wrap" useFlexGap>
            <TextField
              size="small"
              label={t('من', 'מ-')}
              type="number"
              value={settings.salahOffWork?.fridayCloseStartHour ?? 11}
              onChange={(e) => setSettings((s) => ({
                ...s,
                salahOffWork: {
                  ...(s.salahOffWork || DEFAULT_SALAH_OFF_WORK),
                  fridayCloseStartHour: Number(e.target.value),
                },
              }))}
              inputProps={{ min: 0, max: 23 }}
              sx={{ width: 110 }}
              disabled={settings.salahOffWork?.fridayCloseEnabled === false}
            />
            <TextField
              size="small"
              label={t('إلى (غير شاملة)', 'עד (לא כולל)')}
              type="number"
              value={settings.salahOffWork?.fridayCloseEndHour ?? 14}
              onChange={(e) => setSettings((s) => ({
                ...s,
                salahOffWork: {
                  ...(s.salahOffWork || DEFAULT_SALAH_OFF_WORK),
                  fridayCloseEndHour: Number(e.target.value),
                },
              }))}
              inputProps={{ min: 1, max: 24 }}
              sx={{ width: 140 }}
              disabled={settings.salahOffWork?.fridayCloseEnabled === false}
            />
            <Typography variant="caption" fontWeight={700} color="text.secondary" sx={{ alignSelf: 'center' }}>
              {t('افتراضي: 11:00 → 14:00', 'ברירת מחדל: 11:00 → 14:00')}
            </Typography>
          </Stack>
        </Box>

        <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5} alignItems={{ sm: 'center' }} sx={{ mb: 1.5 }}>
          <TextField
            type="date"
            size="small"
            label={t('معاينة يوم', 'תצוגת יום')}
            value={blockDate}
            onChange={(e) => setBlockDate(e.target.value)}
            InputLabelProps={{ shrink: true }}
          />
          <Button
            variant="outlined"
            startIcon={salahPreview.loading ? <CircularProgress size={14} /> : <Refresh />}
            disabled={salahPreview.loading}
            onClick={async () => {
              setSalahPreview((p) => ({ ...p, loading: true, error: '' }));
              try {
                clearPrayerMemoryCache();
                const timings = await getPrayerTimesForDate(
                  blockDate,
                  settings.salahOffWork || DEFAULT_SALAH_OFF_WORK,
                  { force: true }
                );
                const windows = buildSalahOffWindows(
                  blockDate,
                  timings,
                  settings.salahOffWork || DEFAULT_SALAH_OFF_WORK
                );
                setSalahPreview({ loading: false, windows, error: '' });
                setOk(t('تم تحديث أوقات الصلاة من الإنترنت', 'זמני תפילה עודכנו מהאינטרנט'));
              } catch (e) {
                setSalahPreview({
                  loading: false,
                  windows: [],
                  error: e.message || t('فشل جلب أوقات الصلاة', 'טעינת זמני תפילה נכשלה'),
                });
              }
            }}
            sx={{ fontWeight: 800 }}
          >
            {t('تحديث أوقات الصلاة الآن', 'עדכן זמני תפילה עכשיו')}
          </Button>
          <Button variant="contained" onClick={saveHours} disabled={savingHours} sx={{ fontWeight: 800 }}>
            {t('حفظ إعدادات الصلاة', 'שמירת הגדרות תפילה')}
          </Button>
        </Stack>

        {salahPreview.error && (
          <Alert severity="error" sx={{ mb: 1.5, textAlign: 'right' }}>{salahPreview.error}</Alert>
        )}
        {salahPreview.windows.length > 0 && (
          <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap sx={{ mb: 1 }}>
            {salahPreview.windows.map((w) => (
              <Chip
                key={w.name}
                color="warning"
                variant="outlined"
                label={`${w.name} ${w.salahTime} · ${w.start.format('HH:mm')}–${w.end.format('HH:mm')}`}
                sx={{ fontWeight: 700 }}
              />
            ))}
          </Stack>
        )}

        <Divider sx={{ my: 2.5 }} />

        <Stack direction="row" spacing={1} alignItems="center" sx={{ mb: 0.5 }}>
          <EventBusy color="warning" />
          <Typography fontWeight={900}>
            {t('إغلاق أيام وساعات عن الطلاب', 'חסימת ימים ושעות מתלמידים')}
          </Typography>
        </Stack>
        <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
          {t(
            'أغلق يوماً كاملاً أو ساعات محددة فقط — الساعات المغلقة لا تظهر في جدول الحجز.',
            'חסמו יום שלם או שעות ספציפיות — שעות חסומות לא יופיעו בלוח ההזמנות.'
          )}
        </Typography>

        <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5} alignItems={{ sm: 'center' }} sx={{ mb: 2 }}>
          <TextField
            type="date"
            label={t('اختر اليوم', 'בחרו יום')}
            value={blockDate}
            onChange={(e) => setBlockDate(e.target.value)}
            InputLabelProps={{ shrink: true }}
            sx={{ minWidth: 180 }}
          />
          <Button
            variant="contained"
            color="warning"
            startIcon={<EventBusy />}
            onClick={addBlockedDate}
            disabled={savingHours || !blockDate}
            sx={{ fontWeight: 800 }}
          >
            {t('إغلاق اليوم كاملاً', 'חסימת היום במלואו')}
          </Button>
          <Button
            variant="outlined"
            color="warning"
            startIcon={<AccessTime />}
            onClick={blockAllHoursOnDay}
            disabled={savingHours || !blockDate || (settings.blockedDates || []).includes(blockDate)}
            sx={{ fontWeight: 800 }}
          >
            {t('إغلاق كل الساعات', 'חסימת כל השעות')}
          </Button>
        </Stack>

        {/* One-off hours for this calendar date */}
        <Box
          sx={{
            mb: 2,
            p: 1.75,
            borderRadius: 2.5,
            bgcolor: 'rgba(26,155,142,0.06)',
            border: '1px solid rgba(26,155,142,0.22)',
          }}
        >
          <Typography fontWeight={800} sx={{ mb: 0.5 }}>
            {t(
              `ساعات عمل خاصة لـ ${blockDate || '—'}`,
              `שעות עבודה מיוחדות ל-${blockDate || '—'}`
            )}
          </Typography>
          <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mb: 1.25 }}>
            {t(
              'اختياري: غيّر ساعات هذا التاريخ فقط (لا يؤثر على باقي نفس يوم الأسبوع).',
              'אופציונלי: שנו שעות לתאריך זה בלבד (לא משפיע על שאר אותו יום בשבוע).'
            )}
            {(settings.dateHours || {})[blockDate]
              ? ` · ${t('مفعّل', 'פעיל')}`
              : ` · ${t('يستخدم ساعات يوم الأسبوع', 'משתמש בשעות יום השבוע')}`}
          </Typography>
          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5} alignItems={{ sm: 'center' }}>
            <TextField
              size="small"
              label={t('من', 'מ-')}
              type="number"
              value={dateHoursDraft.startHour}
              onChange={(e) => setDateHoursDraft((d) => ({ ...d, startHour: Number(e.target.value) }))}
              inputProps={{ min: 0, max: 23 }}
              sx={{ width: 110 }}
            />
            <TextField
              size="small"
              label={t('إلى', 'עד')}
              type="number"
              value={dateHoursDraft.endHour}
              onChange={(e) => setDateHoursDraft((d) => ({ ...d, endHour: Number(e.target.value) }))}
              inputProps={{ min: 1, max: 24 }}
              sx={{ width: 110 }}
            />
            <Button
              variant="contained"
              color="success"
              onClick={saveDateHoursOverride}
              disabled={savingHours || !blockDate}
              sx={{ fontWeight: 800 }}
            >
              {t('حفظ لهذا اليوم', 'שמירה ליום זה')}
            </Button>
            {(settings.dateHours || {})[blockDate] && (
              <Button
                variant="outlined"
                onClick={clearDateHoursOverride}
                disabled={savingHours}
                sx={{ fontWeight: 800 }}
              >
                {t('إزالة التخصيص', 'הסרת התאמה')}
              </Button>
            )}
          </Stack>
        </Box>

        <Typography fontWeight={800} sx={{ mb: 1 }}>
          {t(
            `ساعات ${blockDate || '—'} (اضغط لإغلاق / فتح)`,
            `שעות ${blockDate || '—'} (לחיצה לסגירה / פתיחה)`
          )}
        </Typography>
        {(settings.blockedDates || []).includes(blockDate) ? (
          <Alert severity="warning" sx={{ mb: 2, textAlign: 'right' }}>
            {t(
              'هذا اليوم مغلق بالكامل. احذف الإغلاق من القائمة بالأسفل لفتح ساعات محددة.',
              'היום חסום במלואו. הסירו את החסימה מהרשימה למטה כדי לפתוח שעות.'
            )}
          </Alert>
        ) : (
          <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap sx={{ mb: 2 }}>
            {slotChoices.map((time) => {
              const key = blockedSlotKey(blockDate, time);
              const closed = (settings.blockedSlots || []).includes(key);
              return (
                <Chip
                  key={time}
                  label={time}
                  clickable
                  color={closed ? 'warning' : 'default'}
                  variant={closed ? 'filled' : 'outlined'}
                  onClick={() => toggleBlockedHour(time)}
                  disabled={savingHours || !blockDate}
                  sx={{
                    fontWeight: 800,
                    minWidth: 72,
                    opacity: closed ? 1 : 0.85,
                  }}
                />
              );
            })}
          </Stack>
        )}
        <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mb: 2 }}>
          {t(
            'البرتقالي = مغلق عن الطلاب · الرمادي = متاح',
            'כתום = חסום מתלמידים · אפור = פנוי'
          )}
        </Typography>

        <Typography fontWeight={800} sx={{ mb: 1 }}>
          {t('أيام مغلقة بالكامل', 'ימים חסומים במלואם')}
        </Typography>
        <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap sx={{ mb: 2 }}>
          {(settings.blockedDates || []).map((d) => (
            <Chip
              key={d}
              label={d}
              onDelete={() => removeBlockedDate(d)}
              color="warning"
              variant="outlined"
            />
          ))}
          {(settings.blockedDates || []).length === 0 && (
            <Typography variant="body2" color="text.secondary">
              {t('لا توجد أيام مغلقة بالكامل', 'אין ימים חסומים במלואם')}
            </Typography>
          )}
        </Stack>

        <Typography fontWeight={800} sx={{ mb: 1 }}>
          {t('ساعات مغلقة (محددة)', 'שעות חסומות (ספציפיות)')}
        </Typography>
        <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap>
          {(settings.blockedSlots || []).map((key) => {
            const parsed = parseBlockedSlotKey(key);
            return (
              <Chip
                key={key}
                icon={<AccessTime sx={{ fontSize: 16 }} />}
                label={parsed ? `${parsed.date} · ${parsed.time}` : key}
                onDelete={() => removeBlockedSlot(key)}
                color="warning"
                variant="outlined"
                sx={{ fontWeight: 700 }}
              />
            );
          })}
          {(settings.blockedSlots || []).length === 0 && (
            <Typography variant="body2" color="text.secondary">
              {t('لا توجد ساعات مغلقة محددة', 'אין שעות חסומות ספציפיות')}
            </Typography>
          )}
        </Stack>
      </Paper>
      </Collapse>

      {/* Add booking */}
      <Collapse in={panel === 'add'} unmountOnExit>
      <Paper sx={{ p: 2.5, mb: 3, borderRadius: 3, border: '1px solid rgba(26,107,181,0.15)' }}>
        <Stack direction="row" spacing={1} alignItems="center" sx={{ mb: 2 }}>
          <PersonAdd color="primary" />
          <Typography fontWeight={900}>
            {t('حجز ساعة لطالب محدد', 'הזמנת שעה לתלמיד ספציפי')}
          </Typography>
        </Stack>
        <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
          {t(
            'اختر الطالب بالاسم أو Gmail، ثم التاريخ والساعة — يُرسل إشعار واتساب/بريد للطالب.',
            'בחרו תלמיד לפי שם או Gmail ואז תאריך ושעה — נשלחת הודעת WhatsApp/אימייל לתלמיד.'
          )}
        </Typography>
        <Stack spacing={2}>
          <Autocomplete
            options={students}
            value={students.find((s) => s.id === addForm.studentId) || null}
            onChange={(_, v) => setAddForm((f) => ({ ...f, studentId: v?.id || '' }))}
            getOptionLabel={(s) => studentLabel(s)}
            isOptionEqualToValue={(a, b) => a?.id === b?.id}
            filterOptions={(opts, state) => {
              const q = String(state.inputValue || '').trim().toLowerCase();
              if (!q) return opts;
              return opts.filter((s) => studentLabel(s).toLowerCase().includes(q)
                || String(s.email || '').toLowerCase().includes(q)
                || String(s.phoneNumber || '').includes(q));
            }}
            renderInput={(params) => (
              <TextField
                {...params}
                name="ownerAddStudent"
                label={t('اختر الطالب (اسم / Gmail)', 'בחרו תלמיד (שם / Gmail)')}
                placeholder={t('ابحث…', 'חיפוש…')}
                inputProps={{
                  ...params.inputProps,
                  name: 'ownerAddStudent',
                }}
              />
            )}
            fullWidth
          />
          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
            <TextField
              id="owner-add-date"
              name="ownerAddDate"
              type="date"
              label={t('التاريخ', 'תאריך')}
              value={addForm.date}
              onChange={(e) => setAddForm((f) => ({ ...f, date: e.target.value }))}
              InputLabelProps={{ shrink: true }}
              inputProps={{ name: 'ownerAddDate' }}
              fullWidth
            />
            <TextField
              select
              id="owner-add-time"
              name="ownerAddTime"
              label={t('الوقت', 'שעה')}
              value={addForm.time}
              onChange={(e) => setAddForm((f) => ({ ...f, time: e.target.value }))}
              SelectProps={{ native: true }}
              fullWidth
            >
              {addFormSlotChoices.map((slot) => (
                <option key={slot} value={slot}>{slot}</option>
              ))}
            </TextField>
            <TextField
              select
              id="owner-add-duration"
              name="ownerAddDuration"
              label={t('المدة', 'משך')}
              value={addForm.duration}
              onChange={(e) => setAddForm((f) => ({ ...f, duration: Number(e.target.value) }))}
              SelectProps={{ native: true }}
              sx={{ minWidth: 120 }}
            >
              {[1, 2].map((h) => (
                <option key={h} value={h}>{h} {t('ساعة', 'שעות')}</option>
              ))}
            </TextField>
          </Stack>
          <TextField
            id="owner-add-note"
            name="ownerAddNote"
            label={t('ملاحظة (اختياري)', 'הערה (רשות)')}
            value={addForm.note}
            onChange={(e) => setAddForm((f) => ({ ...f, note: e.target.value }))}
            inputProps={{ name: 'ownerAddNote' }}
            fullWidth
          />
          <Button variant="contained" onClick={addOwnerBooking} sx={{ fontWeight: 900, alignSelf: 'flex-start' }}>
            {t('حفظ الحجز', 'שמירת ההזמנה')}
          </Button>
        </Stack>
      </Paper>
      </Collapse>

      {isOwner && (
      <Collapse in={panel === 'notice'} unmountOnExit>
      <Paper sx={{ p: 2, mb: 2, borderRadius: 3 }}>
        <Stack direction="row" spacing={1} alignItems="center" sx={{ mb: 1.5 }}>
          <Notifications color="primary" />
          <Typography fontWeight={900}>
            {t('إشعار للطلاب', 'התראה לתלמידים')}
          </Typography>
        </Stack>
        <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
          {t(
            'المالك فقط: اكتب الرسالة، ثم أرسلها لطالب واحد أو لكل الطلاب بضغطة. تصل إلى بريد الطالب، وتظهر أيضاً داخل الموقع.',
            'הבעלים בלבד: כתבו הודעה, ואז שלחו לתלמיד אחד או לכל התלמידים בלחיצה. מגיעה למייל של התלמיד וגם באתר.'
          )}
        </Typography>
        <Stack spacing={1.5}>
          <Autocomplete
            options={students}
            value={smsStudent}
            onChange={(_e, value) => setSmsStudent(value)}
            getOptionLabel={studentLabel}
            isOptionEqualToValue={(a, b) => a.id === b.id}
            renderInput={(params) => (
              <TextField
                {...params}
                name="ownerNoticeStudent"
                label={t('طالب واحد', 'תלמיד אחד')}
                placeholder={t('اسم أو بريد', 'שם או אימייל')}
                inputProps={{
                  ...params.inputProps,
                  name: 'ownerNoticeStudent',
                }}
              />
            )}
          />
          {smsStudent && (
            <Typography variant="body2" fontWeight={700}>
              {smsStudent.email || smsStudent.phoneNumber || smsStudent.phone}
            </Typography>
          )}
          <TextField
            id="owner-notice-message"
            name="ownerNoticeMessage"
            label={t('الرسالة', 'ההודעה')}
            value={smsText}
            onChange={(e) => setSmsText(e.target.value)}
            multiline
            minRows={2}
            fullWidth
            inputProps={{ maxLength: 480, name: 'ownerNoticeMessage' }}
          />
          <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap>
            <Button
              variant="contained"
              startIcon={smsSending ? <CircularProgress size={16} color="inherit" /> : <Notifications />}
              disabled={smsSending || !smsStudent || !smsText.trim()}
              onClick={() => sendOneNotice(smsStudent?.id, smsText)}
              sx={{ fontWeight: 900 }}
            >
              {t('إرسال لهذا الطالب', 'שליחה לתלמיד זה')}
            </Button>
            <Button
              variant="outlined"
              startIcon={smsSending ? <CircularProgress size={16} /> : <Notifications />}
              disabled={smsSending || !smsText.trim() || students.length === 0}
              onClick={sendAllNotices}
              sx={{ fontWeight: 900 }}
            >
              {t(`إرسال البريد لكل الطلاب (${students.length})`, `שליחת מייל לכל התלמידים (${students.length})`)}
            </Button>
          </Stack>
        </Stack>
      </Paper>
      </Collapse>
      )}

      <Collapse in={panel === 'site'} unmountOnExit>
        <Paper sx={{ p: 2, mb: 2, borderRadius: 3 }}>
          <Typography fontWeight={900} sx={{ mb: 0.5 }}>
            {t('رسالة تظهر للطلاب فور فتح الموقع', 'הודעה שמופיעה לתלמידים מיד עם פתיחת האתר')}
          </Typography>
          <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
            {t(
              'تظهر أعلى الصفحات، وتظهر أيضاً تحت جدول الحجز.',
              'מופיעה בראש הדפים, וגם מתחת ללוח ההזמנות.'
            )}
          </Typography>
          <TextField
            id="site-note-ar"
            name="siteNoteAr"
            label={t('الرسالة بالعربية', 'ההודעה בערבית')}
            value={settings.noteAr || ''}
            onChange={(e) => setSettings((s) => ({ ...s, noteAr: e.target.value }))}
            inputProps={{ name: 'siteNoteAr' }}
            fullWidth
            multiline
            minRows={2}
            sx={{ mb: 1.5 }}
          />
          <TextField
            id="site-note-he"
            name="siteNoteHe"
            label={t('الرسالة بالعبرية', 'ההודעה בעברית')}
            value={settings.noteHe || ''}
            onChange={(e) => setSettings((s) => ({ ...s, noteHe: e.target.value }))}
            inputProps={{ name: 'siteNoteHe' }}
            fullWidth
            multiline
            minRows={2}
            sx={{ mb: 1.5 }}
          />
          <Button
            variant="contained"
            startIcon={savingHours ? <CircularProgress size={16} color="inherit" /> : <Save />}
            onClick={saveHours}
            disabled={savingHours}
            sx={{ fontWeight: 900 }}
          >
            {t('حفظ الرسالة', 'שמירת ההודעה')}
          </Button>
        </Paper>
      </Collapse>

      {/* Bookings search + pretty cards */}
      <Paper
        elevation={0}
        sx={{
          p: { xs: 2, md: 2.5 },
          borderRadius: 3.5,
          border: '1px solid rgba(26,107,181,0.14)',
          background:
            'radial-gradient(700px 280px at 100% 0%, rgba(26,107,181,0.08), transparent 55%), #fff',
        }}
      >
        <Stack direction="row" spacing={1} alignItems="center" sx={{ mb: 0.5 }}>
          <Search color="primary" />
          <Typography fontWeight={900} sx={{ fontSize: '1.2rem' }}>
            {t('بحث عن طالب', 'חיפוש תלמיד')}
          </Typography>
        </Stack>
        <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
          {t(
            'ابحث بالاسم أو البريد أو الهاتف. تظهر كل حجوزات الطالب مع العدّاد.',
            'חפשו לפי שם, אימייל או טלפון. יופיעו כל ההזמנות של התלמיד עם המונה.'
          )}
        </Typography>

        <Autocomplete
          options={students}
          value={selectedStudent}
          inputValue={filter}
          onChange={(_, value) => {
            setSelectedStudent(value);
            setFilter(value ? studentLabel(value) : '');
            if (value) {
              setDayView('');
              setTimeFilter('all');
            }
          }}
          onInputChange={(_, value, reason) => {
            if (reason === 'reset') return;
            setFilter(value);
            if (reason === 'clear' || !String(value || '').trim()) {
              setSelectedStudent(null);
              return;
            }
            if (selectedStudent && studentLabel(selectedStudent) !== value) {
              setSelectedStudent(null);
            }
            setDayView('');
            setTimeFilter('all');
          }}
          getOptionLabel={(s) => studentLabel(s)}
          isOptionEqualToValue={(a, b) => a?.id === b?.id}
          filterOptions={(opts, state) => {
            const q = String(state.inputValue || '').trim().toLowerCase();
            if (!q) return opts;
            return opts.filter((s) => studentSearchText(s).includes(q)
              || q.split(/\s+/).every((tok) => studentSearchText(s).includes(tok)));
          }}
          renderInput={(params) => (
            <TextField
              {...params}
              id="booking-student-search"
              name="bookingStudentSearch"
              label={t('ابحث عن أي طالب', 'חפשו כל תלמיד')}
              placeholder={t('الاسم أو البريد أو الهاتف', 'שם, אימייל או טלפון')}
              inputProps={{
                ...params.inputProps,
                name: 'bookingStudentSearch',
              }}
              InputProps={{
                ...params.InputProps,
                startAdornment: (
                  <>
                    <InputAdornment position="start">
                      <Search sx={{ color: 'primary.main' }} />
                    </InputAdornment>
                    {params.InputProps.startAdornment}
                  </>
                ),
              }}
            />
          )}
          sx={{
            mb: 2,
            '& .MuiOutlinedInput-root': {
              borderRadius: 2.5,
              bgcolor: 'rgba(238,244,248,0.7)',
              fontWeight: 700,
            },
          }}
        />

        {studentRows.length > 0 && (
          <Stack spacing={1} sx={{ mb: 2 }}>
            {studentRows.map((row) => (
              <StudentBookingCounts key={row.key} name={row.name} stats={bookingStats(row.list)} />
            ))}
          </Stack>
        )}

        {pendingCancellations.length > 0 && (
          <Box
            sx={{
              mb: 2.5,
              p: 2,
              borderRadius: 3,
              bgcolor: 'rgba(180, 83, 9, 0.08)',
              border: '1px solid rgba(180, 83, 9, 0.28)',
            }}
          >
            <Typography fontWeight={900} sx={{ mb: 1.25 }}>
              {t(
                `طلبات إلغاء بانتظار القبول أو الرفض: ${pendingCancellations.length}`,
                `בקשות ביטול ממתינות לאישור או לדחייה: ${pendingCancellations.length}`
              )}
            </Typography>
            <Stack spacing={1.25}>
              {pendingCancellations.map((b) => {
                const start = parseAppointmentStart(b);
                return (
                  <Box
                    key={`cancel-${b.id}`}
                    sx={{
                      p: 1.5,
                      borderRadius: 2,
                      bgcolor: '#fff',
                      border: '1px solid rgba(180, 83, 9, 0.18)',
                    }}
                  >
                    <Typography fontWeight={900}>
                      {b.studentName || t('بدون اسم', 'ללא שם')}
                    </Typography>
                    <Typography variant="body2" fontWeight={700} color="text.secondary">
                      {b.studentPhone || '—'}
                      {' · '}
                      {start ? start.format('YYYY-MM-DD HH:mm') : (b.date || '—')}
                      {' · '}
                      {b.title || t('محاضرة', 'שיעור')}
                    </Typography>
                    {isOwner && <CancellationDecisionButtons booking={b} />}
                  </Box>
                );
              })}
            </Stack>
          </Box>
        )}

        {/* Day view — click a day to see all its bookings */}
        <Box
          sx={{
            mb: 2.5,
            p: 2,
            borderRadius: 3,
            bgcolor: dayView ? 'rgba(26,107,181,0.08)' : 'rgba(238,244,248,0.65)',
            border: '1px solid',
            borderColor: dayView ? 'primary.light' : 'rgba(26,107,181,0.12)',
          }}
        >
          <Stack direction="row" spacing={1} alignItems="center" sx={{ mb: 1 }}>
            <CalendarMonth color="primary" />
            <Typography fontWeight={900}>
              {t('حجوزات ٣ أشهر من تاريخ', 'הזמנות ל-3 חודשים מתאריך')}
            </Typography>
          </Stack>
          <Typography variant="body2" color="text.secondary" sx={{ mb: 1.5 }}>
            {t(
              'اختر تاريخاً لعرض كل الحجوزات من ذلك اليوم حتى ٣ أشهر بعده، وليس الشهر الحالي فقط.',
              'בחרו תאריך כדי לראות את כל ההזמנות מאותו יום ועד 3 חודשים אחריו, לא רק החודש הנוכחי.'
            )}
          </Typography>

          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5} alignItems={{ sm: 'center' }} sx={{ mb: 1.5 }}>
            <TextField
              id="booking-day-view"
              name="bookingDayView"
              type="date"
              label={t('التاريخ', 'תאריך')}
              value={dayView || dayjs().format('YYYY-MM-DD')}
              onChange={(e) => openDayView(e.target.value)}
              InputLabelProps={{ shrink: true }}
              inputProps={{ name: 'bookingDayView' }}
              sx={{ minWidth: 180 }}
            />
            <Button
              variant="contained"
              onClick={() => openDayView(dayView || dayjs().format('YYYY-MM-DD'))}
              sx={{ fontWeight: 900 }}
            >
              {t('عرض حجوزات ٣ أشهر', 'הצג הזמנות ל-3 חודשים')}
            </Button>
            {dayView && (
              <Button variant="outlined" onClick={clearDayView} sx={{ fontWeight: 800 }}>
                {t('إلغاء فلتر التاريخ', 'בטל סינון תאריך')}
              </Button>
            )}
          </Stack>

          {dayView && (
            <Alert severity="info" sx={{ mt: 1.5, textAlign: 'right' }}>
              {t(
                `من ${dayView} حتى ${rangeEnd}: ${filteredBookings.length} حجز (مرتّبة حسب التاريخ والساعة)`,
                `מ-${dayView} עד ${rangeEnd}: ${filteredBookings.length} הזמנות (לפי תאריך ושעה)`
              )}
            </Alert>
          )}
        </Box>

        {!dayView && studentSearchActive && (
          <ToggleButtonGroup
            exclusive
            fullWidth
            value={timeFilter}
            onChange={(_, v) => v && setTimeFilter(v)}
            sx={{
              mb: 2.5,
              borderRadius: 2.5,
              overflow: 'hidden',
              border: '1px solid rgba(26,107,181,0.12)',
              '& .MuiToggleButton-root': {
                fontWeight: 800,
                textTransform: 'none',
                border: 0,
                py: 1,
              },
            }}
          >
            <ToggleButton value="upcoming">
              {t(`القادمة (${searchCounts.upcoming})`, `קרובים (${searchCounts.upcoming})`)}
            </ToggleButton>
            <ToggleButton value="past">
              {t(`السابقة (${searchCounts.past})`, `קודמים (${searchCounts.past})`)}
            </ToggleButton>
            <ToggleButton value="all">
              {t(`الكل (${searchCounts.all})`, `הכל (${searchCounts.all})`)}
            </ToggleButton>
          </ToggleButtonGroup>
        )}

        {(dayView || studentSearchActive) && (
        <Typography fontWeight={800} color="text.secondary" sx={{ mb: 1.5 }}>
          {dayView
            ? t(
              `حجوزات من ${dayView} حتى ${rangeEnd}: ${filteredBookings.length}`,
              `הזמנות מ-${dayView} עד ${rangeEnd}: ${filteredBookings.length}`
            )
            : t(
              `كل حجوزات البحث: ${filteredBookings.length} · القادمة ${searchCounts.upcoming} · السابقة ${searchCounts.past}`,
              `כל הזמנות החיפוש: ${filteredBookings.length} · קרובים ${searchCounts.upcoming} · קודמים ${searchCounts.past}`
            )}
        </Typography>
        )}

        <Stack spacing={1.5}>
          {filteredBookings.map((b) => {
            const start = parseAppointmentStart(b);
            const dayKey = start ? start.format('YYYY-MM-DD') : '';
            const left = daysUntilExpiry(b);
            const isBlocked = b.source === 'owner_block'
              || String(b.title || '').includes('غير متاح')
              || String(b.title || '').includes('לא זמין');
            return (
              <Box
                key={b.id}
                sx={{
                  display: 'grid',
                  gridTemplateColumns: { xs: '1fr', sm: '88px 1fr' },
                  gap: 1.75,
                  p: 1.75,
                  borderRadius: 3,
                  bgcolor: '#fff',
                  border: '1px solid rgba(26,107,181,0.12)',
                  boxShadow: '0 8px 22px rgba(15, 50, 90, 0.06)',
                  transition: '0.15s ease',
                  '&:hover': {
                    boxShadow: '0 12px 28px rgba(15, 50, 90, 0.1)',
                    transform: 'translateY(-1px)',
                  },
                }}
              >
                <Box
                  component="button"
                  type="button"
                  onClick={() => dayKey && openDayView(dayKey)}
                  title={t('عرض كل الحجوزات لثلاثة أشهر من هذا اليوم', 'הצג את כל ההזמנות ל-3 חודשים מיום זה')}
                  sx={{
                    border: 0,
                    cursor: dayKey ? 'pointer' : 'default',
                    borderRadius: 2.5,
                    bgcolor: dayView && dayKey >= dayView && dayKey <= rangeEnd
                      ? 'rgba(26,107,181,0.22)'
                      : 'rgba(26,107,181,0.1)',
                    color: 'primary.dark',
                    display: 'grid',
                    placeItems: 'center',
                    textAlign: 'center',
                    py: 1.25,
                    font: 'inherit',
                    transition: '0.15s ease',
                    '&:hover': dayKey ? {
                      bgcolor: 'rgba(26,107,181,0.28)',
                    } : undefined,
                  }}
                >
                  <CalendarMonth sx={{ fontSize: 20, mb: 0.25, opacity: 0.85 }} />
                  <Typography sx={{ fontWeight: 900, fontSize: '1.3rem', lineHeight: 1 }}>
                    {start ? start.format('D') : '—'}
                  </Typography>
                  <Typography sx={{ fontWeight: 800, fontSize: '0.8rem' }}>
                    {start ? start.format('MMM') : ''}
                  </Typography>
                </Box>

                <Box sx={{ minWidth: 0 }}>
                  <Stack
                    direction={{ xs: 'column', md: 'row' }}
                    spacing={1.25}
                    justifyContent="space-between"
                    alignItems={{ md: 'flex-start' }}
                  >
                    <Box sx={{ minWidth: 0, flex: 1 }}>
                      <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap>
                        <Typography fontWeight={900} sx={{ fontSize: '1.05rem' }}>
                          {b.studentName || t('بدون اسم', 'ללא שם')}
                        </Typography>
                        <Chip
                          size="small"
                          label={
                            isBlocked
                              ? t('مغلق', 'חסום')
                              : isCancellationPending(b)
                                ? t('إلغاء قيد الموافقة', 'ביטול ממתין לאישור')
                                : t('مؤكد', 'מאושר')
                          }
                          color={isBlocked ? 'default' : isCancellationPending(b) ? 'warning' : 'success'}
                          sx={{ fontWeight: 800 }}
                        />
                      </Stack>

                      <Stack spacing={0.35} sx={{ mt: 1 }}>
                        <Stack direction="row" spacing={1.5} alignItems="center" flexWrap="wrap" useFlexGap>
                          <Stack direction="row" spacing={0.5} alignItems="center">
                            <AccessTime sx={{ fontSize: 16, color: 'primary.main' }} />
                            <Typography fontWeight={800}>
                              {start ? start.format('HH:mm') : '—'}
                            </Typography>
                          </Stack>
                          <Typography color="text.secondary" fontWeight={700}>
                            {b.duration || b.hours || 1} {t('ساعة', 'שעות')}
                          </Typography>
                          {start && (
                            <Typography variant="caption" color="text.secondary" fontWeight={700}>
                              {start.format('YYYY-MM-DD')}
                            </Typography>
                          )}
                          {left != null && left <= 14 && (
                            <Typography variant="caption" color="warning.dark" fontWeight={700}>
                              {t(`${left}ي للحذف`, `${left} ימים למחיקה`)}
                            </Typography>
                          )}
                        </Stack>
                        {b.note ? (
                          <Typography variant="caption" color="text.secondary">
                            {b.note}
                          </Typography>
                        ) : null}
                        {isOwner && <CancellationDecisionButtons booking={b} />}
                      </Stack>
                    </Box>

                    <Stack direction="row" spacing={0.5} flexWrap="wrap" useFlexGap>
                      <IconButton
                        color="success"
                        onClick={() => sendStudentReminderChannels(b, 'day_before')}
                        title={t('تذكير واتساب للطالب', 'תזכורת WhatsApp לתלמיד')}
                      >
                        <WhatsApp />
                      </IconButton>
                      {isOwner && (
                      <IconButton
                        color="primary"
                        disabled={smsBookingId === b.id}
                        onClick={() => {
                          const start2 = parseAppointmentStart(b);
                          const when = start2 ? start2.format('YYYY-MM-DD HH:mm') : (b.date || '');
                          const mins = start2 ? start2.diff(dayjs(), 'minute') : 99999;
                          const kind = mins > 0 && mins <= 180 ? 'hours3' : 'day_before';
                          const msg = buildStudentLectureReminderMessage({ ...b, date: when }, kind);
                          sendOneNotice(b.studentId, msg, b.id);
                        }}
                        title={t('إرسال إشعار لهذا الطالب', 'שליחת התראה לתלמיד זה')}
                      >
                        {smsBookingId === b.id
                          ? <CircularProgress size={18} />
                          : <Notifications />}
                      </IconButton>
                      )}
                      <IconButton
                        color="info"
                        onClick={() => {
                          setReassignBooking(b);
                          setReassignStudent(students.find((s) => s.id === b.studentId) || null);
                        }}
                        title={t('تعيين لطالب آخر', 'העברה לתלמיד אחר')}
                      >
                        <SwapHoriz />
                      </IconButton>
                      <IconButton
                        color="error"
                        onClick={() => deleteBooking(b.id)}
                        title={t('حذف — تعود الساعة للجدول', 'מחיקה — השעה חוזרת ללוח')}
                      >
                        <Delete />
                      </IconButton>
                    </Stack>
                  </Stack>
                </Box>
              </Box>
            );
          })}

          {(dayView || studentSearchActive) && filteredBookings.length === 0 && (
            <Box
              sx={{
                py: 5,
                px: 2,
                textAlign: 'center',
                borderRadius: 3,
                border: '1px dashed rgba(26,107,181,0.28)',
                bgcolor: 'rgba(238,244,248,0.5)',
              }}
            >
              <Person sx={{ fontSize: 40, color: 'primary.light', mb: 1 }} />
              <Typography fontWeight={900} sx={{ mb: 0.5 }}>
                {studentSearchActive
                  ? t('لا حجوزات لهذا الطالب', 'אין הזמנות לתלמיד זה')
                  : t('لا توجد حجوزات في هذه الأشهر الثلاثة', 'אין הזמנות בשלושת החודשים האלה')}
              </Typography>
              <Typography color="text.secondary" variant="body2">
                {studentSearchActive
                  ? t('جرّب طالباً آخر أو اعرض الكل', 'נסו תלמיד אחר או הציגו הכל')
                  : t('اختر تاريخاً آخر أو ابحث عن طالب', 'בחרו תאריך אחר או חפשו תלמיד')}
              </Typography>
            </Box>
          )}
        </Stack>
      </Paper>

      <Dialog
        open={Boolean(reassignBooking)}
        onClose={() => { setReassignBooking(null); setReassignStudent(null); }}
        fullWidth
        maxWidth="sm"
        dir="rtl"
      >
        <DialogTitle sx={{ fontWeight: 900 }}>
          {t('تعيين هذا الحجز لطالب محدد', 'שיוך הזמנה זו לתלמיד ספציפי')}
        </DialogTitle>
        <DialogContent>
          <Typography variant="body2" color="text.secondary" fontWeight={700} sx={{ mb: 2 }}>
            {reassignBooking
              ? `${reassignBooking.studentName || '—'} · ${reassignBooking.date || ''}`
              : ''}
          </Typography>
          <Autocomplete
            options={students}
            value={reassignStudent}
            onChange={(_, v) => setReassignStudent(v)}
            getOptionLabel={(s) => studentLabel(s)}
            isOptionEqualToValue={(a, b) => a?.id === b?.id}
            renderInput={(params) => (
              <TextField
                {...params}
                label={t('الطالب الجديد (اسم / Gmail)', 'תלמיד חדש (שם / Gmail)')}
              />
            )}
          />
        </DialogContent>
        <DialogActions sx={{ px: 3, pb: 2 }}>
          <Button onClick={() => { setReassignBooking(null); setReassignStudent(null); }} sx={{ fontWeight: 800 }}>
            {t('إلغاء', 'ביטול')}
          </Button>
          <Button variant="contained" onClick={confirmReassign} sx={{ fontWeight: 900 }}>
            {t('حفظ التعيين', 'שמירת השיוך')}
          </Button>
        </DialogActions>
      </Dialog>
    </Container>
    </Box>
  );
}
