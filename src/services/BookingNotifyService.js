import { getFunctions, httpsCallable } from 'firebase/functions';
import { auth } from './FirebaseService';

export async function notifyBookingCreated(bookingId) {
  if (!bookingId) return null;
  const functions = getFunctions(auth.app, 'europe-west1');
  const call = httpsCallable(functions, 'notifyBookingCreated');
  const res = await call({ bookingId });
  return res.data;
}
