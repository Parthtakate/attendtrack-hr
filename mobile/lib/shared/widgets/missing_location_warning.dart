import 'package:flutter/material.dart';
import '../ist_time.dart';

/// Tells that an employee's phone stopped sending its location during a shift.
class MissingLocationWarning extends StatelessWidget {
  const MissingLocationWarning({super.key, required this.since});

  final Object since;

  @override
  Widget build(BuildContext context) {
    return Padding(
      padding: const EdgeInsets.only(top: 4),
      child: Row(
        children: [
          const Icon(Icons.gps_off, size: 18, color: Colors.orange),
          const SizedBox(width: 6),
          Expanded(
            child: Text('No location received since ${formatIstTime(since)}'),
          ),
        ],
      ),
    );
  }
}
