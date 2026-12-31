import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import CustomerBooking from './components/CustomerBooking';
import api from './api';

jest.mock('axios', () => ({
  create: () => ({
    get: jest.fn(),
    post: jest.fn(),
    interceptors: { request: { use: jest.fn() }, response: { use: jest.fn() } },
  }),
}));

window.scrollTo = () => {};

beforeEach(() => {
  api.post.mockReset();
  api.get.mockImplementation((url) => Promise.resolve({
    data: url.includes('available-slots')
      ? { availableSlots: ['09:00', '14:30'] }
      : { business: { id: 1, business_name: 'City Clinic' }, services: [{ id: 5, name: 'Checkup', duration_minutes: 30, price: 0 }], staff: [] },
  }));
});

const fillIn = async () => {
  render(<CustomerBooking businessId="1" />);
  fireEvent.click(await screen.findByRole('button', { name: /Checkup/ }));
  fireEvent.click(await screen.findByRole('button', { name: '2:30 PM' }));
  fireEvent.change(await screen.findByLabelText(/Full name/), { target: { value: 'Asha' } });
  fireEvent.click(screen.getByRole('button', { name: 'Confirm booking' }));
};

test('a customer books an appointment', async () => {
  api.post.mockResolvedValue({ data: { bookingDetails: { staffId: null } } });
  await fillIn();
  await screen.findByText('You are booked, Asha');
  expect(api.post.mock.calls[0][1]).toMatchObject({ businessId: 1, serviceId: 5, customerName: 'Asha', time: '14:30' });
  expect(screen.queryByText('₹0')).toBeNull();
});

test('when someone was faster, the free times are shown again', async () => {
  api.post.mockRejectedValue({ response: { status: 409, data: { error: 'This time slot is already booked.' } } });
  await fillIn();
  await screen.findByText('This time slot is already booked.');
  await waitFor(() => expect(screen.getByRole('button', { name: '9:00 AM' })).toBeTruthy());
});
