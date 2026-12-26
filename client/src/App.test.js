import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import App from './App';
import api from './api';

jest.mock('axios', () => ({
  create: () => ({
    get: jest.fn(),
    post: jest.fn(),
    interceptors: { request: { use: jest.fn() }, response: { use: jest.fn() } },
  }),
}));

beforeEach(() => {
  localStorage.clear();
  api.get.mockResolvedValue({ data: { services: 3, staff: 2, appointmentsToday: 5, waitingNow: 4 } });
});

test('logging in opens the dashboard and survives a refresh', async () => {
  api.post.mockResolvedValue({ data: { token: 't', businessId: 7, businessName: 'My Salon' } });
  const { container, unmount } = render(<App />);
  fireEvent.change(container.querySelector('[name=email]'), { target: { name: 'email', value: 'a@b.c' } });
  fireEvent.change(container.querySelector('[name=password]'), { target: { name: 'password', value: 'password1' } });
  fireEvent.click(screen.getByRole('button', { name: 'Login' }));
  await screen.findByText('Dashboard Overview');
  await waitFor(() => expect(screen.getByText('5')).toBeTruthy());

  unmount();
  render(<App />);
  await screen.findByText('Dashboard Overview');
});

test('without a session the login form is shown', () => {
  render(<App />);
  expect(screen.getByText('Welcome Back')).toBeTruthy();
});
