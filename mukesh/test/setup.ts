// Global test setup. Keeps tests hermetic: no real network, no real user data.
process.env.MUKESH_TEST = '1';

// A stable, obviously fake key used by several suites.
process.env.MUKESH_TEST_KEY = 'sk-test-000000000000000000000000';

export const TEST_HOME = `/tmp/mukesh-test-${process.pid}`;
