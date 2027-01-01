import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:geolocator/geolocator.dart';
import '../../core/network/dio_client.dart';
import '../../core/notifications/fcm_notification_service.dart';
import '../../core/services/foreground_location_service.dart';
import '../attendance/attendance_history_screen.dart';
import '../attendance/attendance_repository.dart';
import '../attendance/selfie_attendance_screen.dart';
import '../location/location_tracking_status_screen.dart';
import '../auth/auth_repository.dart';
import '../auth/login_screen.dart';
import '../leaves/leave_balances_screen.dart';
import '../leaves/leave_labels.dart';
import '../leaves/leaves_dashboard_screen.dart';
import '../location/location_timeline_screen.dart';
import '../payroll/employee_payslips_screen.dart';
import '../payroll/payroll_dashboard_screen.dart';
import '../shifts/shifts_screen.dart';
import '../supervisor/supervisor_my_team_screen.dart';
import '../supervisor/supervisor_team_attendance_screen.dart';
import '../admin/admin_audit_logs_screen.dart';
import '../admin/admin_user_management_screen.dart';
import '../admin/app_config_screen.dart';
import '../admin/company_profile_screen.dart';
import '../admin/office_locations_screen.dart';
import '../admin/salary_policy_screen.dart';
import '../auth/user_profile_screen.dart';
import '../field_visits/field_visit_dashboard_screen.dart';
import '../hr/hr_attendance_overview_screen.dart';
import '../hr/hr_employee_list_screen.dart';
import '../hr/hr_missed_check_outs_screen.dart';
import '../hr/hr_reports_screen.dart';
import '../holidays/holiday_management_screen.dart';
import '../notifications/notifications_screen.dart';

class RoleHomeScreen extends ConsumerStatefulWidget {
  const RoleHomeScreen({
    super.key,
    required this.user,
    required this.deviceId,
  });

  final AuthUser user;
  final String deviceId;

  /// Replaces the current screen with the home screen, once the user has signed
  /// in and accepted the privacy notice. Push notifications are set up on the
  /// way; the app works without them when Firebase is not configured.
  static Future<void> open(
    BuildContext context,
    WidgetRef ref, {
    required AuthUser user,
    required String deviceId,
  }) async {
    try {
      await FcmNotificationService(ref.read(dioClientProvider)).initialize(
        userRole: user.role,
        onNavigate: (_) {},
      );
    } catch (_) {}
    if (!context.mounted) return;
    Navigator.of(context).pushReplacement(
      MaterialPageRoute(
        builder: (_) => RoleHomeScreen(user: user, deviceId: deviceId),
      ),
    );
  }

  @override
  ConsumerState<RoleHomeScreen> createState() => _RoleHomeScreenState();
}

class _RoleHomeScreenState extends ConsumerState<RoleHomeScreen>
    with WidgetsBindingObserver {
  String _attendanceState = 'NOT_CHECKED_IN';
  String? _todayAttendanceId;
  DateTime _checkInAt = DateTime.now();
  String? _missedCheckOutDate;
  String? _halfDayLeave;
  int _attendanceRequests = 0;
  bool _isAttendanceScreenOpen = false;
  bool _isResumingTracking = false;
  String? _trackingProblem;

  bool get _canSelfAttend =>
      widget.user.role == 'EMPLOYEE' ||
      widget.user.role == 'SUPERVISOR' ||
      widget.user.role == 'HR';

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
    if (_canSelfAttend) {
      _loadTodayAttendance();
    }
  }

  @override
  void dispose() {
    WidgetsBinding.instance.removeObserver(this);
    super.dispose();
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    if (state == AppLifecycleState.resumed && _canSelfAttend) {
      _loadTodayAttendance();
    }
  }

  Future<void> _loadTodayAttendance() async {
    final request = ++_attendanceRequests;
    try {
      final data =
          await ref.read(attendanceRepositoryProvider).getTodayState();
      // A late reply from before a check-out must not start tracking again.
      if (mounted && request == _attendanceRequests) {
        setState(() {
          _attendanceState =
              (data['state'] as String?) ?? 'NOT_CHECKED_IN';
          _todayAttendanceId = data['attendanceId'] as String?;
          // Counted back from now, because the phone's clock can be wrong.
          _checkInAt = DateTime.now().subtract(
            Duration(minutes: data['openForMin'] as int? ?? 0),
          );
          _missedCheckOutDate = data['missedCheckOutDate'] as String?;
          _halfDayLeave = data['halfDayLeave'] as String?;
        });
        await _resumeTracking();
      }
    } catch (_) {
      // Non-blocking; user can still refresh
    }
  }

  /// Tracking stops when the phone restarts, so it is started again for an open
  /// shift when the app is opened.
  Future<void> _resumeTracking() async {
    final attendanceId = _todayAttendanceId;
    final checkInAt = _checkInAt;
    final token = ref.read(accessTokenProvider);
    if (_isResumingTracking ||
        _attendanceState != 'CHECKED_IN' ||
        attendanceId == null ||
        ForegroundLocationService.isShiftOver(checkInAt) ||
        token == null ||
        // The check-in and check-out screen starts and stops tracking itself.
        _isAttendanceScreenOpen ||
        // Tried again when the app is back on screen.
        WidgetsBinding.instance.lifecycleState != AppLifecycleState.resumed) {
      return;
    }

    _isResumingTracking = true;
    try {
      if (!await ForegroundLocationService.isTracking(attendanceId)) {
        if (_trackingProblem == null &&
            await Geolocator.checkPermission() == LocationPermission.denied) {
          await Geolocator.requestPermission();
        }
        await ForegroundLocationService.start(
          attendanceId: attendanceId,
          baseUrl: ref.read(dioClientProvider).options.baseUrl,
          accessToken: token,
          deviceId: widget.deviceId,
          checkInAt: checkInAt,
        );
      }
      _tellOnce(await ForegroundLocationService.recordingProblem());
      await ForegroundLocationService.updateNotification();
    } catch (_) {
      _tellOnce('Checked in, but location tracking could not start.');
    } finally {
      _isResumingTracking = false;
    }
  }

  /// Closing a permission dialog brings the app back here, so the same problem is
  /// not told again until it has been solved.
  void _tellOnce(String? problem) {
    if (mounted && problem != null && problem != _trackingProblem) {
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(content: Text(problem)),
      );
    }
    _trackingProblem = problem;
  }

  void _openLeave(LeaveView view) {
    Navigator.push(
      context,
      MaterialPageRoute(
        builder: (_) => LeavesDashboardScreen(
          currentUserId: widget.user.id,
          currentUserRole: widget.user.role,
          view: view,
        ),
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    final user = widget.user;
    final deviceId = widget.deviceId;
    final isAdmin = user.role == 'ADMIN';
    final isHrOrAdmin = user.role == 'HR' || isAdmin;
    final isSupervisor = user.role == 'SUPERVISOR';
    final isEmployee = user.role == 'EMPLOYEE';

    final hasCheckedIn = _attendanceState == 'CHECKED_IN';
    final hasCheckedOut = _attendanceState == 'CHECKED_OUT';
    final isOnLeave = _attendanceState == 'ON_LEAVE';
    final missedCheckOutDate = _missedCheckOutDate;
    final attendanceNotes = [
      if (_halfDayLeave != null)
        'Half-day leave today: ${halfDayName(_halfDayLeave).toLowerCase()}.',
      if (missedCheckOutDate != null)
        'No check-out on $missedCheckOutDate. '
            '${isHrOrAdmin ? 'Another HR user or an admin must' : 'HR will'} correct it.',
    ];
    final todayAttendanceId = _todayAttendanceId;

    return Scaffold(
      appBar: AppBar(
        title: Text('AttendTrack (${user.role})'),
        actions: [
          IconButton(
            icon: const Icon(Icons.notifications),
            onPressed: () => Navigator.push(
              context,
              MaterialPageRoute(builder: (_) => const NotificationsScreen()),
            ),
          ),
          IconButton(
            icon: const Icon(Icons.person),
            onPressed: () => Navigator.push(
              context,
              MaterialPageRoute(
                builder: (_) => UserProfileScreen(user: user, deviceId: deviceId),
              ),
            ),
          ),
          IconButton(
            icon: const Icon(Icons.logout),
            onPressed: () async {
              // Never throws, so the login screen always follows.
              await ref.read(authRepositoryProvider).logout(deviceId);
              if (context.mounted) {
                Navigator.of(context).pushAndRemoveUntil(
                  MaterialPageRoute(builder: (_) => const LoginScreen()),
                  (_) => false,
                );
              }
            },
          ),
        ],
      ),
      body: ListView(
        padding: const EdgeInsets.all(16),
        children: [
          Card(
            child: ListTile(
              leading: const Icon(Icons.person),
              title: Text(user.name),
              subtitle: Text('${user.phone} • ${user.department ?? 'General'}'),
            ),
          ),
          const SizedBox(height: 12),
          if (_canSelfAttend)
            ListTile(
              leading: Icon(
                hasCheckedOut
                    ? Icons.check_circle
                    : isOnLeave
                        ? Icons.event_busy
                        : hasCheckedIn
                            ? Icons.logout
                            : Icons.camera_front,
                color: hasCheckedOut || isOnLeave
                    ? Colors.grey
                    : hasCheckedIn
                        ? Colors.red
                        : Colors.green,
              ),
              title: Text(
                hasCheckedOut
                    ? 'Checked Out Today'
                    : isOnLeave
                        ? 'On Leave Today'
                        : hasCheckedIn
                            ? 'Selfie Check-Out'
                            : 'Selfie Check-In',
              ),
              subtitle: attendanceNotes.isEmpty ? null : Text(attendanceNotes.join('\n')),
              onTap: (hasCheckedOut || isOnLeave)
                  ? null
                  : () async {
                      _isAttendanceScreenOpen = true;
                      await Navigator.push(
                        context,
                        MaterialPageRoute(
                          builder: (_) => SelfieAttendanceScreen(
                            isCheckOut: hasCheckedIn,
                            attendanceId: todayAttendanceId,
                            deviceId: deviceId,
                            onCheckInSuccess: _loadTodayAttendance,
                            onCheckOutSuccess: _loadTodayAttendance,
                          ),
                        ),
                      );
                      _isAttendanceScreenOpen = false;
                      await _loadTodayAttendance();
                    },
            ),
          if (_canSelfAttend)
            ListTile(
              leading: const Icon(Icons.history, color: Colors.indigo),
              title: const Text('Attendance History'),
              onTap: () => Navigator.push(
                context,
                MaterialPageRoute(
                  builder: (_) => AttendanceHistoryScreen(employeeId: user.id),
                ),
              ),
            ),
          if (_canSelfAttend)
            ListTile(
              leading: const Icon(Icons.gps_fixed, color: Colors.teal),
              title: const Text('Location Tracking Status'),
              onTap: () => Navigator.push(
                context,
                MaterialPageRoute(
                  builder: (_) => const LocationTrackingStatusScreen(),
                ),
              ),
            ),
          if (!isAdmin)
            ListTile(
              leading: const Icon(Icons.timeline, color: Colors.blue),
              title: const Text('Location Timeline'),
              onTap: () => Navigator.push(
                context,
                MaterialPageRoute(
                  builder: (_) => LocationTimelineScreen(
                    currentUserId: user.id,
                    currentUserRole: user.role,
                  ),
                ),
              ),
            ),
          ListTile(
            leading: const Icon(Icons.event_note, color: Colors.orange),
            title: const Text('My Leave'),
            onTap: () => _openLeave(LeaveView.own),
          ),
          if (isEmployee)
            ListTile(
              leading: const Icon(Icons.receipt_long, color: Colors.purple),
              title: const Text('My Payslips'),
              onTap: () => Navigator.push(
                context,
                MaterialPageRoute(
                  builder: (_) => EmployeePayslipsScreen(employeeId: user.id),
                ),
              ),
            ),
          if (isSupervisor)
            ListTile(
              leading: const Icon(Icons.group, color: Colors.blue),
              title: const Text('My Team'),
              onTap: () => Navigator.push(
                context,
                MaterialPageRoute(
                  builder: (_) => const SupervisorMyTeamScreen(),
                ),
              ),
            ),
          if (isSupervisor)
            ListTile(
              leading: const Icon(Icons.fact_check, color: Colors.teal),
              title: const Text('Team Attendance'),
              onTap: () => Navigator.push(
                context,
                MaterialPageRoute(
                  builder: (_) => const SupervisorTeamAttendanceScreen(),
                ),
              ),
            ),
          if (isSupervisor)
            ListTile(
              leading: const Icon(Icons.event_note, color: Colors.orange),
              title: const Text('Team Leave'),
              onTap: () => _openLeave(LeaveView.team),
            ),
          if (isHrOrAdmin)
            const Padding(
              padding: EdgeInsets.fromLTRB(4, 12, 4, 4),
              child: Text(
                'HR Operations',
                style: TextStyle(fontWeight: FontWeight.bold, color: Colors.grey),
              ),
            ),
          if (isHrOrAdmin)
            ListTile(
              leading: const Icon(Icons.analytics, color: Colors.indigo),
              title: const Text('HR Daily Summary'),
              onTap: () => Navigator.push(
                context,
                MaterialPageRoute(
                  builder: (_) => const HrReportsScreen(),
                ),
              ),
            ),
          if (isHrOrAdmin)
            ListTile(
              leading: const Icon(Icons.people, color: Colors.blueGrey),
              title: const Text('HR Employee List'),
              onTap: () => Navigator.push(
                context,
                MaterialPageRoute(
                  builder: (_) => const HrEmployeeListScreen(),
                ),
              ),
            ),
          if (isHrOrAdmin)
            ListTile(
              leading: const Icon(Icons.fact_check, color: Colors.teal),
              title: const Text('HR Attendance Overview'),
              onTap: () => Navigator.push(
                context,
                MaterialPageRoute(
                  builder: (_) => const HrAttendanceOverviewScreen(),
                ),
              ),
            ),
          if (isHrOrAdmin)
            ListTile(
              leading: const Icon(Icons.edit_calendar, color: Colors.teal),
              title: const Text('Missed Check-Outs'),
              onTap: () => Navigator.push(
                context,
                MaterialPageRoute(
                  builder: (_) => HrMissedCheckOutsScreen(currentUserId: user.id),
                ),
              ),
            ),
          if (isHrOrAdmin)
            ListTile(
              leading: const Icon(Icons.event_note, color: Colors.orange),
              title: const Text('Leave Requests'),
              onTap: () => _openLeave(LeaveView.company),
            ),
          if (isHrOrAdmin)
            ListTile(
              leading: const Icon(Icons.event_available, color: Colors.orange),
              title: const Text('Leave Balances'),
              onTap: () => Navigator.push(
                context,
                MaterialPageRoute(
                  builder: (_) => LeaveBalancesScreen(currentUserId: user.id),
                ),
              ),
            ),
          if (isHrOrAdmin)
            ListTile(
              leading: const Icon(Icons.calendar_month, color: Colors.teal),
              title: const Text('Holidays & Working Days'),
              subtitle: const Text('India calendar, company holidays, weekly offs'),
              onTap: () => Navigator.push(
                context,
                MaterialPageRoute(
                  builder: (_) => const HolidayManagementScreen(),
                ),
              ),
            ),
          if (isHrOrAdmin)
            ListTile(
              leading: const Icon(Icons.payments, color: Colors.teal),
              title: const Text('Payroll Management'),
              onTap: () => Navigator.push(
                context,
                MaterialPageRoute(
                  builder: (_) => const PayrollDashboardScreen(),
                ),
              ),
            ),
          if (isHrOrAdmin) const Divider(),
          if (isAdmin)
            const Padding(
              padding: EdgeInsets.fromLTRB(4, 8, 4, 4),
              child: Text(
                'Admin & Configuration',
                style: TextStyle(fontWeight: FontWeight.bold, color: Colors.grey),
              ),
            ),
          if (isAdmin)
            ListTile(
              leading: const Icon(Icons.business, color: Colors.indigo),
              title: const Text('Company Profile'),
              onTap: () => Navigator.push(
                context,
                MaterialPageRoute(
                  builder: (_) => CompanyProfileScreen(currentUserRole: user.role),
                ),
              ),
            ),
          if (isAdmin)
            ListTile(
              leading: const Icon(Icons.manage_accounts, color: Colors.indigo),
              title: const Text('Admin User Management'),
              onTap: () => Navigator.push(
                context,
                MaterialPageRoute(
                  builder: (_) => AdminUserManagementScreen(currentUserId: user.id),
                ),
              ),
            ),
          if (isAdmin)
            ListTile(
              leading: const Icon(Icons.security, color: Colors.deepPurple),
              title: const Text('Audit Logs'),
              onTap: () => Navigator.push(
                context,
                MaterialPageRoute(
                  builder: (_) => const AdminAuditLogsScreen(),
                ),
              ),
            ),
          if (isAdmin)
            ListTile(
              leading: const Icon(Icons.system_update, color: Colors.indigo),
              title: const Text('App Force-Update Config'),
              onTap: () => Navigator.push(
                context,
                MaterialPageRoute(
                  builder: (_) => AppConfigScreen(currentUserRole: user.role),
                ),
              ),
            ),
          if (isAdmin)
            ListTile(
              leading: const Icon(Icons.location_on_outlined, color: Colors.indigo),
              title: const Text('Office Locations'),
              onTap: () => Navigator.push(
                context,
                MaterialPageRoute(
                  builder: (_) => OfficeLocationsScreen(currentUserRole: user.role),
                ),
              ),
            ),
          if (isAdmin)
            ListTile(
              leading: const Icon(Icons.account_balance_wallet_outlined, color: Colors.teal),
              title: const Text('Salary Policy'),
              onTap: () => Navigator.push(
                context,
                MaterialPageRoute(
                  builder: (_) => SalaryPolicyScreen(currentUserRole: user.role),
                ),
              ),
            ),
          ListTile(
            leading: const Icon(Icons.schedule, color: Colors.deepOrange),
            title: Text(isHrOrAdmin ? 'Shift Management' : 'My Shifts'),
            onTap: () => Navigator.push(
              context,
              MaterialPageRoute(
                builder: (_) => ShiftsScreen(currentUserRole: user.role),
              ),
            ),
          ),
          ListTile(
            leading: const Icon(Icons.location_city, color: Colors.brown),
            title: const Text('Field Visits'),
            onTap: () => Navigator.push(
              context,
              MaterialPageRoute(
                builder: (_) => FieldVisitDashboardScreen(
                  currentUserId: user.id,
                  currentUserRole: user.role,
                ),
              ),
            ),
          ),
        ],
      ),
    );
  }
}
