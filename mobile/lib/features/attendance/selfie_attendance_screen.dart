import 'dart:async';

import 'package:camera/camera.dart';
import 'package:dio/dio.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:geolocator/geolocator.dart';
import '../../core/network/api_error_mapper.dart';
import '../../core/network/dio_client.dart';
import '../../core/services/foreground_location_service.dart';
import 'attendance_repository.dart';

class SelfieAttendanceScreen extends ConsumerStatefulWidget {
  const SelfieAttendanceScreen({
    super.key,
    required this.isCheckOut,
    required this.deviceId,
    this.attendanceId,
    this.onCheckInSuccess,
    this.onCheckOutSuccess,
  });

  final bool isCheckOut;
  final String deviceId;
  final String? attendanceId;
  final VoidCallback? onCheckInSuccess;
  final VoidCallback? onCheckOutSuccess;

  @override
  ConsumerState<SelfieAttendanceScreen> createState() =>
      _SelfieAttendanceScreenState();
}

class _SelfieAttendanceScreenState
    extends ConsumerState<SelfieAttendanceScreen> {
  CameraController? _cameraController;
  bool _isInitializing = true;
  bool _isSubmitting = false;
  bool _isCompleted = false;
  String? _errorMessage;
  String? _successMessage;

  @override
  void initState() {
    super.initState();
    _initFrontCamera();
  }

  Future<void> _initFrontCamera() async {
    try {
      final cameras = await availableCameras();
      final frontCamera = cameras.firstWhere(
        (c) => c.lensDirection == CameraLensDirection.front,
        orElse: () => throw Exception('No front camera available'),
      );

      final controller = CameraController(
        frontCamera,
        ResolutionPreset.medium,
        enableAudio: false,
      );
      await controller.initialize();

      if (!mounted) return;
      setState(() {
        _cameraController = controller;
        _isInitializing = false;
      });
    } catch (e) {
      if (!mounted) return;
      final denied =
          e is CameraException && e.code.startsWith('CameraAccessDenied');
      setState(() {
        _isInitializing = false;
        _errorMessage = denied
            ? 'Camera permission denied. Enable it in app settings.'
            : 'Could not start the front camera.';
      });
    }
  }

  Future<Position> _getValidatedPosition() async {
    final serviceEnabled = await Geolocator.isLocationServiceEnabled();
    if (!serviceEnabled) {
      throw Exception('Location services are disabled. Please enable GPS.');
    }

    var permission = await Geolocator.checkPermission();
    if (permission == LocationPermission.denied) {
      permission = await Geolocator.requestPermission();
      if (permission == LocationPermission.denied) {
        throw Exception('Location permission denied.');
      }
    }
    if (permission == LocationPermission.deniedForever) {
      throw Exception(
        'Location permission permanently denied. Enable it in app settings.',
      );
    }
    if (await ForegroundLocationService.isApproximateOnly()) {
      throw Exception('Precise location is off. Enable it in app settings.');
    }

    final position = await Geolocator.getCurrentPosition(
      locationSettings: const LocationSettings(
        accuracy: LocationAccuracy.high,
        timeLimit: Duration(seconds: 15),
      ),
    );

    if (position.accuracy > 100) {
      throw Exception(
        'GPS accuracy is too low (${position.accuracy.toStringAsFixed(0)}m). '
        'Must be 100m or better.',
      );
    }

    return position;
  }

  Future<void> _captureAndSubmit() async {
    if (_cameraController == null || !_cameraController!.value.isInitialized) {
      return;
    }

    setState(() {
      _isSubmitting = true;
      _errorMessage = null;
      _successMessage = null;
    });

    // Attendance is saved even when tracking fails, so that is reported separately.
    var trackingFailed = false;
    try {
      final file = await _cameraController!.takePicture();
      final bytes = await file.readAsBytes();
      final position = await _getValidatedPosition();
      final repo = ref.read(attendanceRepositoryProvider);

      if (widget.isCheckOut) {
        if (widget.attendanceId == null) {
          throw Exception('Missing attendance ID for checkout.');
        }
        await repo.checkOut(
          attendanceId: widget.attendanceId!,
          selfieBytes: bytes,
          lat: position.latitude,
          lng: position.longitude,
          accuracy: position.accuracy,
        );
        try {
          await ForegroundLocationService.stop();
        } catch (_) {
          trackingFailed = true;
        }
        widget.onCheckOutSuccess?.call();
      } else {
        final result = await repo.checkIn(
          selfieBytes: bytes,
          lat: position.latitude,
          lng: position.longitude,
          accuracy: position.accuracy,
          deviceId: widget.deviceId,
        );
        final data = result['data'];
        final newAttendanceId = data is Map ? data['id']?.toString() : null;
        final token = ref.read(accessTokenProvider);
        if (newAttendanceId != null && token != null) {
          try {
            await ForegroundLocationService.start(
              attendanceId: newAttendanceId,
              baseUrl: ref.read(dioClientProvider).options.baseUrl,
              accessToken: token,
              deviceId: widget.deviceId,
              // By the phone's own clock, because that also measures the shift.
              checkInAt: DateTime.now(),
            );
          } catch (_) {
            trackingFailed = true;
          }
        } else {
          trackingFailed = true;
        }
        widget.onCheckInSuccess?.call();
      }

      if (!mounted) return;
      setState(() {
        _isCompleted = true;
        if (trackingFailed) {
          _errorMessage = widget.isCheckOut
              ? 'Checked out, but location tracking could not be stopped.'
              : 'Checked in, but location tracking could not start.';
        } else {
          _successMessage = widget.isCheckOut
              ? 'Checked out successfully.'
              : 'Checked in successfully.';
        }
      });
    } on DioException catch (e) {
      if (!mounted) return;
      final code = e.response?.statusCode;
      final body = e.response?.data;
      final reason = body is Map && body['error'] is Map
          ? body['error']['message']?.toString()
          : null;
      setState(() {
        if (code == 409) {
          _isCompleted = true;
          _errorMessage = widget.isCheckOut
              ? 'Already checked out for today.'
              : 'Already checked in for today.';
        } else {
          // Shown as sent: it holds the office name, which can be written in any way.
          _errorMessage =
              reason != null && reason.startsWith('Outside office geofence')
                  ? reason
                  : ApiErrorMapper.toFriendlyMessage(e);
        }
      });
    } catch (e) {
      if (!mounted) return;
      // Messages thrown above are written for the user; anything else is technical.
      final text = e.toString();
      setState(() {
        if (e is TimeoutException) {
          _errorMessage = 'Could not get your location. Please try again.';
        } else {
          _errorMessage = text.startsWith('Exception: ')
              ? text.replaceFirst('Exception: ', '')
              : ApiErrorMapper.toFriendlyMessage(e);
        }
      });
    } finally {
      if (mounted) {
        setState(() => _isSubmitting = false);
      }
    }
  }

  @override
  void dispose() {
    _cameraController?.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final title = widget.isCheckOut ? 'Selfie Check-Out' : 'Selfie Check-In';

    return Scaffold(
      appBar: AppBar(title: Text(title)),
      body: Padding(
        padding: const EdgeInsets.all(16),
        child: Column(
          children: [
            Expanded(
              child: _isInitializing
                  ? const Center(child: CircularProgressIndicator())
                  : _cameraController != null &&
                          _cameraController!.value.isInitialized
                      ? ClipRRect(
                          borderRadius: BorderRadius.circular(12),
                          child: CameraPreview(_cameraController!),
                        )
                      : const Center(child: Text('Front camera unavailable')),
            ),
            const SizedBox(height: 16),
            if (_errorMessage != null)
              Text(
                _errorMessage!,
                style: const TextStyle(color: Colors.red),
                textAlign: TextAlign.center,
              ),
            if (_successMessage != null)
              Text(
                _successMessage!,
                style: const TextStyle(color: Colors.green),
                textAlign: TextAlign.center,
              ),
            const SizedBox(height: 12),
            SizedBox(
              width: double.infinity,
              child: FilledButton.icon(
                onPressed: _isSubmitting || _isInitializing || _isCompleted
                    ? null
                    : _captureAndSubmit,
                icon: _isSubmitting
                    ? const SizedBox(
                        width: 18,
                        height: 18,
                        child: CircularProgressIndicator(strokeWidth: 2),
                      )
                    : Icon(_isCompleted ? Icons.check_circle : Icons.camera_alt),
                label: Text(
                  _isCompleted
                      ? (widget.isCheckOut ? 'Checked Out' : 'Checked In')
                      : _isSubmitting
                          ? 'Submitting...'
                          : title,
                ),
              ),
            ),
          ],
        ),
      ),
    );
  }
}
