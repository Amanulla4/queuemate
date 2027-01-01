import { localDate } from './dates';

// Opens WhatsApp with the message already written. The owner still presses Send.
export const whatsappLink = (customer, { businessName, businessId, ahead, serving }) => {
  const token = `token ${customer.token_number}`;
  const news = serving
    ? `it is your turn now (${token}). Please come to the counter.`
    : ahead === 0
      ? `your turn is next (${token}). Please be ready.`
      : `you are in the queue with ${token}. ${ahead} ${ahead === 1 ? 'person is' : 'people are'} ahead of you.`;
  const page = `${window.location.origin}/queue/${businessId}?token=${customer.token_number}&day=${localDate()}`;
  const text = `Hello ${customer.customer_name}, ${news}\n${serving ? '' : `See your place: ${page}\n`}${businessName}`;
  return `https://wa.me/${customer.customer_phone}?text=${encodeURIComponent(text)}`;
};
