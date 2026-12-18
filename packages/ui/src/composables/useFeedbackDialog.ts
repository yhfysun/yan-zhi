import { ref } from 'vue';

export const feedbackDialogOpen = ref(false);
export const feedbackDialogTab = ref<'submit' | 'mine'>('submit');

export function openFeedbackDialog(tab: 'submit' | 'mine' = 'submit') {
  feedbackDialogTab.value = tab;
  feedbackDialogOpen.value = true;
}

export function closeFeedbackDialog() {
  feedbackDialogOpen.value = false;
}
