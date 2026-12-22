import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import '../attendance/attendance_history_screen.dart';
import '../attendance/attendance_repository.dart';
import '../attendance/selfie_attendance_screen.dart';
import '../location/location_tracking_status_screen.dart';
import '../auth/auth_repository.dart';
import '../auth/login_screen.dart';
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

  @override
  ConsumerState<RoleHomeScreen> createState() => _RoleHomeScreenState();
}

class _RoleHomeScreenState extends ConsumerState<RoleHomeScreen>
    with WidgetsBindingObserver {
  String _attendanceState = 'NOT_CHECKED_IN';
  String? _todayAttendanceId;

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
    try {
      final data =
          await ref.read(attendanceRepositoryProvider).getTodayState();
      if (mounted) {
        setState(() {
          _attendanceState =
              (data['state'] as String?) ?? 'NOT_CHECKED_IN';
          _todayAttendanceId = data['attendanceId'] as String?;
        });
      }
    } catch (_) {
      // Non-blocking; user can still refresh
    }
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
    final isIncomplete = _attendanceState == 'INCOMPLETE';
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
              await ref.read(authRepositoryProvider).logout(deviceId);
              if (context.mounted) {
                Navigator.of(context).pushReplacement(
                  MaterialPageRoute(builder: (_) => const LoginScreen()),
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
                    : hasCheckedIn
                        ? Icons.logout
                        : Icons.camera_front,
                color: hasCheckedOut
                    ? Colors.grey
                    : hasCheckedIn
                        ? Colors.red
                        : Colors.green,
              ),
              title: Text(
                hasCheckedOut
                    ? 'Checked Out Today'
                    : isIncomplete
                        ? 'Attendance Pending HR Correction'
                        : hasCheckedIn
                            ? 'Selfie Check-Out'
                            : 'Selfie Check-In',
              ),
              onTap: (hasCheckedOut || isIncomplete)
                  ? null
                  : () async {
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
                  builder: (_) => const AttendanceHistoryScreen(),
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
            title: const Text('Leave Management'),
            onTap: () => Navigator.push(
              context,
              MaterialPageRoute(
                builder: (_) => LeavesDashboardScreen(
                  currentUserId: user.id,
                  currentUserRole: user.role,
                ),
              ),
            ),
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
