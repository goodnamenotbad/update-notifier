import process from 'node:process';
import test from 'ava';
import esmock from 'esmock';

const package_ = {
	name: 'update-notifier-tester',
	version: '1.0.0',
};

const createConfig = (values = {}) => {
	const data = new Map(Object.entries({
		optOut: false,
		lastUpdateCheck: 0,
		...values,
	}));

	return {
		get: key => data.get(key),
		set(key, value) {
			data.set(key, value);
		},
		delete(key) {
			data.delete(key);
		},
		has(key) {
			return data.has(key);
		},
		path: 'test-config-path',
	};
};

const importUpdateNotifier = async ({
	config = createConfig(),
	spawn = () => ({unref() {}}),
	latestVersion = async () => '2.0.0',
	isInCi = false,
} = {}) => {
	function ConfigStore() {
		return config;
	}

	return esmock('../update-notifier.js', {
		configstore: ConfigStore,
		'node:child_process': {spawn},
		'latest-version': latestVersion,
		'is-in-ci': isInCi,
	});
};

let argv;
let nodeEnv;

test.beforeEach(() => {
	argv = [...process.argv];
	nodeEnv = process.env.NODE_ENV;
	process.env.NODE_ENV = 'ava-test';
});

test.afterEach(() => {
	process.argv = argv;

	if (nodeEnv === undefined) {
		delete process.env.NODE_ENV;
	} else {
		process.env.NODE_ENV = nodeEnv;
	}
});

test('throws when package name is missing', async t => {
	const {default: UpdateNotifier} = await importUpdateNotifier();

	t.throws(() => new UpdateNotifier({pkg: {version: '1.0.0'}}), {
		message: 'pkg.name and pkg.version required',
	});
});

test('throws when package version is missing', async t => {
	const {default: UpdateNotifier} = await importUpdateNotifier();

	t.throws(() => new UpdateNotifier({pkg: {name: 'update-notifier-tester'}}), {
		message: 'pkg.name and pkg.version required',
	});
});

test('supports deprecated packageName and packageVersion options', async t => {
	const {default: UpdateNotifier} = await importUpdateNotifier();
	const notifier = new UpdateNotifier({
		packageName: package_.name,
		packageVersion: package_.version,
	});

	t.is(notifier._packageName, package_.name);
	t.truthy(notifier.config);
});

test('check clears cached update and exposes it with current package version', async t => {
	const config = createConfig({
		lastUpdateCheck: Date.now(),
		update: {
			current: '0.9.0',
			latest: '2.0.0',
			type: 'major',
			name: package_.name,
		},
	});
	const {default: UpdateNotifier} = await importUpdateNotifier({config});
	const notifier = new UpdateNotifier({pkg: package_});

	notifier.check();

	t.deepEqual(notifier.update, {
		current: package_.version,
		latest: '2.0.0',
		type: 'major',
		name: package_.name,
	});
	t.false(config.has('update'));
});

test('check does not spawn when the update interval has not elapsed', async t => {
	let spawnCalled = false;
	const config = createConfig({lastUpdateCheck: Date.now()});
	const {default: UpdateNotifier} = await importUpdateNotifier({
		config,
		spawn() {
			spawnCalled = true;
			return {unref() {}};
		},
	});
	const notifier = new UpdateNotifier({pkg: package_});

	notifier.check();

	t.false(spawnCalled);
});

test('check spawns a detached update process when the interval has elapsed', async t => {
	let spawnArguments;
	const config = createConfig({lastUpdateCheck: 0});
	const {default: UpdateNotifier} = await importUpdateNotifier({
		config,
		spawn(command, arguments_, options) {
			spawnArguments = {command, arguments_, options};
			return {unref() {}};
		},
	});
	const notifier = new UpdateNotifier({pkg: package_});

	notifier.check();

	t.is(spawnArguments.command, process.execPath);
	t.true(spawnArguments.arguments_[0].endsWith('check.js'));
	t.deepEqual(JSON.parse(spawnArguments.arguments_[1]).pkg, package_);
	t.true(spawnArguments.options.detached);
	t.is(spawnArguments.options.stdio, 'ignore');
});

test('fetchInfo returns the semver update type', async t => {
	const {default: UpdateNotifier} = await importUpdateNotifier({
		async latestVersion(packageName, options) {
			t.is(packageName, package_.name);
			t.deepEqual(options, {version: 'beta'});
			return '2.0.0';
		},
	});
	const notifier = new UpdateNotifier({pkg: package_, distTag: 'beta'});

	t.deepEqual(await notifier.fetchInfo(), {
		latest: '2.0.0',
		current: package_.version,
		type: 'major',
		name: package_.name,
	});
});
