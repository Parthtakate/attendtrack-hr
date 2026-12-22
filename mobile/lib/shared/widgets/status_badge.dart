import 'package:flutter/material.dart';

class StatusBadge extends StatelessWidget {
  const StatusBadge({super.key, required this.status});

  final String status;

  Color _color() {
    switch (status.toUpperCase()) {
      case 'PRESENT':
      case 'APPROVED':
      case 'COMPLETED':
      case 'FINALIZED':
        return Colors.green;
      case 'HALF_DAY':
      case 'PENDING':
      case 'IN_PROGRESS':
      case 'DRAFT':
        return Colors.orange;
      case 'ABSENT':
      case 'REJECTED':
      case 'CANCELLED':
        return Colors.red;
      case 'LEAVE':
      case 'ASSIGNED':
        return Colors.blue;
      default:
        return Colors.grey;
    }
  }

  @override
  Widget build(BuildContext context) {
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 4),
      decoration: BoxDecoration(
        color: _color().withValues(alpha: 0.15),
        borderRadius: BorderRadius.circular(12),
        border: Border.all(color: _color()),
      ),
      child: Text(
        status,
        style: TextStyle(
          color: _color(),
          fontSize: 12,
          fontWeight: FontWeight.w600,
        ),
      ),
    );
  }
}
