// jest-dom adds custom jest matchers for asserting on DOM nodes.
// allows you to do things like:
// expect(element).toHaveTextContent(/react/i)
// learn more: https://github.com/testing-library/jest-dom
import '@testing-library/jest-dom';

// The router needs this, and the test browser does not have it
import { TextEncoder } from 'util';
global.TextEncoder = TextEncoder;
