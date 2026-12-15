import { StyleSheet } from 'react-native';
import { Colors } from '../../constants/Colors';

export const multiModelAssistStyles = StyleSheet.create({
  section: {
    borderRadius: 12,
    padding: 12,
    gap: 10,
    borderWidth: 1,
    backgroundColor: 'rgba(255,255,255,0.08)',
    borderColor: 'rgba(255,255,255,0.12)',
  },
  header: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 8,
  },
  headerTitles: {
    flex: 1,
    gap: 2,
  },
  title: {
    color: Colors.white,
    fontSize: 16,
    fontWeight: '700',
  },
  subtitle: {
    color: '#c7d4dd',
    fontSize: 12,
  },
  badgeDisabled: {
    backgroundColor: 'rgba(108,117,125,0.35)',
    borderRadius: 999,
    paddingHorizontal: 10,
    paddingVertical: 4,
  },
  badgeText: {
    color: Colors.white,
    fontSize: 12,
    fontWeight: '700',
  },
  disabledText: {
    color: '#d7dce1',
    fontSize: 13,
    lineHeight: 18,
  },
  retryButton: {
    backgroundColor: 'rgba(255,255,255,0.16)',
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  retryButtonText: {
    color: Colors.white,
    fontSize: 12,
    fontWeight: '600',
  },
  buttonDisabled: {
    opacity: 0.55,
  },
  rowsContainer: {
    gap: 8,
  },
  modelRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    paddingHorizontal: 10,
    paddingVertical: 9,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.16)',
    backgroundColor: 'rgba(255,255,255,0.06)',
  },
  modelRowAdopted: {
    borderColor: Colors.primary,
    backgroundColor: 'rgba(33,150,243,0.18)',
  },
  modelRowInactive: {
    opacity: 0.72,
  },
  modelRowContent: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  modelBadge: {
    backgroundColor: 'rgba(255,255,255,0.14)',
    borderRadius: 6,
    paddingHorizontal: 7,
    paddingVertical: 3,
  },
  modelBadgeText: {
    color: Colors.white,
    fontSize: 11,
    fontWeight: '700',
  },
  summaryContainer: {
    flex: 1,
  },
  runningInline: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  summaryText: {
    color: Colors.white,
    fontSize: 13,
    fontWeight: '600',
  },
  summaryMuted: {
    color: '#b8c4ce',
    fontSize: 12,
    fontWeight: '500',
  },
  adoptPill: {
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 6,
    backgroundColor: 'rgba(255,255,255,0.18)',
  },
  adoptPillSelected: {
    backgroundColor: Colors.primary,
  },
  adoptPillDisabled: {
    opacity: 0.4,
  },
  adoptPillText: {
    color: Colors.white,
    fontSize: 12,
    fontWeight: '700',
  },
  adoptPillTextSelected: {
    color: Colors.white,
  },
  hintText: {
    color: '#d7dce1',
    fontSize: 12,
    lineHeight: 17,
  },
  selectNoneButton: {
    borderRadius: 8,
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.22)',
    backgroundColor: 'rgba(255,255,255,0.06)',
    paddingVertical: 9,
    alignItems: 'center',
  },
  selectNoneButtonSelected: {
    borderColor: Colors.white,
    backgroundColor: 'rgba(255,255,255,0.2)',
  },
  selectNoneButtonText: {
    color: '#d7dce1',
    fontSize: 13,
    fontWeight: '600',
  },
  selectNoneButtonTextSelected: {
    color: Colors.white,
  },
  adoptedPanel: {
    borderRadius: 10,
    padding: 10,
    gap: 8,
    backgroundColor: 'rgba(255,255,255,0.09)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.14)',
  },
  adoptedLabel: {
    color: Colors.white,
    fontSize: 12,
    fontWeight: '700',
  },
  chipsGroup: {
    gap: 6,
  },
  chipsGroupLabel: {
    color: 'rgba(255,255,255,0.75)',
    fontSize: 12,
    fontWeight: '600',
  },
  chipsWrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  chip: {
    paddingVertical: 6,
    paddingHorizontal: 11,
    borderRadius: 16,
    borderWidth: 1,
    backgroundColor: 'rgba(255,255,255,0.12)',
    borderColor: 'rgba(255,255,255,0.25)',
  },
  chipSelected: {
    backgroundColor: Colors.primary,
    borderColor: Colors.primary,
  },
  chipText: {
    color: Colors.white,
    fontSize: 13,
    fontWeight: '500',
  },
  chipTextSelected: {
    color: Colors.white,
  },
  runButton: {
    borderRadius: 8,
    paddingVertical: 10,
    paddingHorizontal: 14,
    backgroundColor: Colors.primary,
    alignItems: 'center',
  },
  runButtonText: {
    color: Colors.white,
    fontSize: 13,
    fontWeight: '700',
  },
  noteDraftAutoHint: {
    color: '#bde4c8',
    fontSize: 12,
    fontWeight: '600',
  },
  noteDraftSkipBox: {
    gap: 6,
    padding: 8,
    borderRadius: 8,
    backgroundColor: 'rgba(255,255,255,0.08)',
  },
  noteDraftPreviewText: {
    color: Colors.white,
    fontSize: 12,
    lineHeight: 17,
  },
  noteDraftAppendButton: {
    alignSelf: 'flex-start',
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 6,
    backgroundColor: Colors.white,
  },
  noteDraftAppendButtonText: {
    color: Colors.primary,
    fontSize: 12,
    fontWeight: '700',
  },
  geminiModelTag: {
    color: '#9fb3c8',
    fontSize: 11,
    fontWeight: '600',
    marginBottom: 2,
  },
});

export const multiModelAssistLightStyles = StyleSheet.create({
  section: {
    backgroundColor: '#f8f9fa',
    borderColor: '#dee2e6',
  },
  title: {
    color: Colors.text,
  },
  subtitle: {
    color: Colors.gray,
  },
  badgeDisabled: {
    backgroundColor: '#e9ecef',
  },
  badgeText: {
    color: Colors.text,
  },
  disabledText: {
    color: Colors.gray,
  },
  retryButton: {
    backgroundColor: '#e9ecef',
  },
  retryButtonText: {
    color: Colors.text,
  },
  runButton: {
    backgroundColor: Colors.primary,
  },
  modelRow: {
    borderColor: '#dee2e6',
    backgroundColor: Colors.white,
  },
  modelRowAdopted: {
    borderColor: Colors.primary,
    backgroundColor: '#eef6ff',
  },
  modelBadge: {
    backgroundColor: '#e9ecef',
  },
  modelBadgeText: {
    color: Colors.text,
  },
  summaryText: {
    color: Colors.text,
  },
  summaryMuted: {
    color: Colors.gray,
  },
  adoptPill: {
    backgroundColor: '#e9ecef',
  },
  adoptPillText: {
    color: Colors.text,
  },
  hintText: {
    color: Colors.gray,
  },
  selectNoneButton: {
    borderColor: '#ced4da',
    backgroundColor: Colors.white,
  },
  selectNoneButtonSelected: {
    borderColor: Colors.text,
    backgroundColor: '#e9ecef',
  },
  selectNoneButtonText: {
    color: Colors.text,
  },
  selectNoneButtonTextSelected: {
    color: Colors.text,
  },
  adoptedPanel: {
    backgroundColor: Colors.white,
    borderColor: '#dee2e6',
  },
  adoptedLabel: {
    color: Colors.text,
  },
  chipsGroupLabel: {
    color: Colors.gray,
  },
  chip: {
    backgroundColor: '#f1f3f5',
    borderColor: '#ced4da',
  },
  chipText: {
    color: Colors.text,
  },
  noteDraftAutoHint: {
    color: '#1b6e35',
  },
  noteDraftSkipBox: {
    backgroundColor: '#f1f3f5',
  },
  noteDraftPreviewText: {
    color: Colors.text,
  },
  noteDraftAppendButton: {
    backgroundColor: Colors.primary,
  },
  noteDraftAppendButtonText: {
    color: Colors.white,
  },
  geminiModelTag: {
    color: Colors.gray,
  },
});
