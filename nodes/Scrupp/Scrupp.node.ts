import type {
	IExecuteFunctions,
	IDataObject,
	INodeExecutionData,
	INodeType,
	INodeTypeDescription,
	IHttpRequestOptions,
} from 'n8n-workflow';
import type { JsonObject } from 'n8n-workflow';
import { NodeApiError, NodeOperationError, sleep } from 'n8n-workflow';

const BASE_URL = 'https://api.scrupp.com/api/v1';

/** FNV-1a, two seeds → 16 hex chars. Enough to tell request bodies apart; no Node built-ins needed. */
function bodyDigest(text: string): string {
	const run = (seed: number) => {
		let h = seed >>> 0;
		for (let i = 0; i < text.length; i++) {
			h ^= text.charCodeAt(i);
			h = Math.imul(h, 0x01000193) >>> 0;
		}
		return h.toString(16).padStart(8, '0');
	};
	return run(0x811c9dc5) + run(0x01000193);
}

type JobType =
	| 'sales_navigator.search'
	| 'linkedin.search'
	| 'apollo.search'
	| 'linkedin.profile'
	| 'company.linkedin'
	| 'company.domain'
	| 'company.name'
	| 'contact.decision_maker.linkedin'
	| 'contact.decision_maker.name'
	| 'contact.decision_maker.domain'
	| 'email.initials'
	| 'email.linkedin';

export class Scrupp implements INodeType {
	description: INodeTypeDescription = {
		displayName: 'Scrupp',
		name: 'scrupp',
		icon: 'file:scrupp.svg',
		group: ['transform'],
		version: 1,
		subtitle: '={{$parameter["operation"]}}',
		description: 'Export LinkedIn and Sales Navigator searches, find decision makers and emails',
		defaults: {
			name: 'Scrupp',
		},
		inputs: ['main'],
		outputs: ['main'],
		credentials: [
			{
				name: 'scruppApi',
				required: true,
			},
		],
		properties: [
			{
				displayName: 'Operation',
				name: 'operation',
				type: 'options',
				noDataExpression: true,
				options: [
					{
						name: 'Enrich LinkedIn Profiles',
						value: 'linkedin.profile',
						description: 'Enrich one or more LinkedIn profile URLs',
						action: 'Enrich linked in profiles',
					},
					{
						name: 'Export LinkedIn Search',
						value: 'linkedin.search',
						description: 'Extract people from a LinkedIn search URL',
						action: 'Export a linked in search',
					},
					{
						name: 'Export Sales Navigator Search',
						value: 'sales_navigator.search',
						description: 'Extract people from a Sales Navigator search URL',
						action: 'Export a sales navigator search',
					},
					{
						name: 'Find Decision Makers',
						value: 'contact.decision_maker.domain',
						description: 'Find decision makers at a company',
						action: 'Find decision makers',
					},
					{
						name: 'Find Emails',
						value: 'email.initials',
						description: 'Find email addresses from names and domains',
						action: 'Find emails',
					},
					{
						name: 'Look Up Company',
						value: 'company.domain',
						description: 'Enrich a company by domain, LinkedIn URL or name',
						action: 'Look up a company',
					},
					{
						name: 'Run Apollo Search',
						value: 'apollo.search',
						description: 'Extract people from an Apollo search URL',
						action: 'Run an apollo search',
					},
				],
				default: 'sales_navigator.search',
			},

			// ---- search-shaped operations -------------------------------------
			{
				displayName: 'Search URL',
				name: 'url',
				type: 'string',
				default: '',
				required: true,
				placeholder: 'https://www.linkedin.com/sales/search/people?query=...',
				description: 'Build the filters in the platform, then paste the URL here',
				displayOptions: {
					show: {
						operation: ['sales_navigator.search', 'linkedin.search', 'apollo.search'],
					},
				},
			},
			{
				displayName: 'Find Emails',
				name: 'withEmails',
				type: 'boolean',
				default: true,
				description: 'Whether to also find email addresses for the extracted people',
				displayOptions: {
					show: {
						operation: ['sales_navigator.search', 'linkedin.search', 'apollo.search'],
					},
				},
			},
			{
				displayName: 'Max Records',
				name: 'max',
				type: 'number',
				default: 100,
				typeOptions: { minValue: 1 },
				description: 'Upper bound on records to extract. Drives the upfront credit hold; unused credits are refunded.',
				displayOptions: {
					show: {
						operation: ['sales_navigator.search', 'linkedin.search', 'apollo.search'],
					},
				},
			},
			{
				displayName: 'Account Email',
				name: 'account',
				type: 'string',
				default: '',
				placeholder: 'you@company.com',
				description: 'Connected account to run with. Required for Apollo, and for Sales Navigator searches that use personal filters.',
				displayOptions: {
					show: {
						operation: ['sales_navigator.search', 'apollo.search'],
					},
				},
			},

			// ---- item-shaped operations ---------------------------------------
			{
				displayName: 'Lookup By',
				name: 'companyBy',
				type: 'options',
				options: [
					{ name: 'Domain', value: 'company.domain' },
					{ name: 'LinkedIn URL', value: 'company.linkedin' },
					{ name: 'Name', value: 'company.name' },
				],
				default: 'company.domain',
				displayOptions: {
					show: { operation: ['company.domain'] },
				},
			},
			{
				displayName: 'Find By',
				name: 'decisionMakerBy',
				type: 'options',
				options: [
					{ name: 'Domain', value: 'contact.decision_maker.domain' },
					{ name: 'Company LinkedIn URL', value: 'contact.decision_maker.linkedin' },
					{ name: 'Company Name', value: 'contact.decision_maker.name' },
				],
				default: 'contact.decision_maker.domain',
				displayOptions: {
					show: { operation: ['contact.decision_maker.domain'] },
				},
			},
			{
				displayName: 'Items',
				name: 'items',
				type: 'string',
				default: '',
				required: true,
				placeholder: 'openai.com, anthropic.com',
				description: 'Comma-separated list, or one value per input item',
				displayOptions: {
					show: {
						operation: ['company.domain', 'contact.decision_maker.domain', 'linkedin.profile'],
					},
				},
			},
			{
				displayName: 'Decision Makers per Company',
				name: 'decisionMakerMax',
				type: 'number',
				default: 10,
				typeOptions: { minValue: 1, maxValue: 2500 },
				displayOptions: {
					show: { operation: ['contact.decision_maker.domain'] },
				},
			},

			// ---- email finding --------------------------------------------------
			{
				displayName: 'People',
				name: 'people',
				type: 'fixedCollection',
				typeOptions: { multipleValues: true },
				default: {},
				placeholder: 'Add Person',
				displayOptions: {
					show: { operation: ['email.initials'] },
				},
				options: [
					{
						name: 'person',
						displayName: 'Person',
						values: [
							{ displayName: 'First Name', name: 'first_name', type: 'string', default: '' },
							{ displayName: 'Last Name', name: 'last_name', type: 'string', default: '' },
							{ displayName: 'Domain', name: 'domain', type: 'string', default: '' },
						],
					},
				],
			},

			// ---- shared ---------------------------------------------------------
			{
				displayName: 'Wait for Results',
				name: 'waitForResult',
				type: 'boolean',
				default: true,
				description: 'Whether to poll until the job finishes and return the records. Turn off to return the job ID immediately and fetch it later.',
			},
			{
				displayName: 'Timeout (Minutes)',
				name: 'timeoutMinutes',
				type: 'number',
				default: 30,
				typeOptions: { minValue: 1 },
				description: 'Give up waiting after this long. The job keeps running on Scrupp and can still be fetched by its ID.',
				displayOptions: {
					show: { waitForResult: [true] },
				},
			},
		],
	};

	async execute(this: IExecuteFunctions): Promise<INodeExecutionData[][]> {
		const inputItems = this.getInputData();
		const returnData: INodeExecutionData[] = [];

		const request = async (options: IHttpRequestOptions): Promise<IDataObject> =>
			(await this.helpers.httpRequestWithAuthentication.call(this, 'scruppApi', {
				baseURL: BASE_URL,
				json: true,
				...options,
			})) as IDataObject;

		for (let i = 0; i < inputItems.length; i++) {
			try {
				const operation = this.getNodeParameter('operation', i) as string;
				const waitForResult = this.getNodeParameter('waitForResult', i) as boolean;

				let type: JobType = operation as JobType;
				const input: IDataObject = {};

				if (['sales_navigator.search', 'linkedin.search', 'apollo.search'].includes(operation)) {
					input.url = this.getNodeParameter('url', i) as string;
					input.with_emails = this.getNodeParameter('withEmails', i) as boolean;
					input.max = this.getNodeParameter('max', i) as number;

					const account = this.getNodeParameter('account', i, '') as string;
					if (account) {
						input.account = account;
					}
				} else if (operation === 'email.initials') {
					const people = this.getNodeParameter('people.person', i, []) as IDataObject[];
					if (people.length === 0) {
						throw new NodeOperationError(this.getNode(), 'Add at least one person to look up', {
							itemIndex: i,
						});
					}
					input.items = people;
				} else {
					if (operation === 'company.domain') {
						type = this.getNodeParameter('companyBy', i) as JobType;
					}
					if (operation === 'contact.decision_maker.domain') {
						type = this.getNodeParameter('decisionMakerBy', i) as JobType;
						input.max = this.getNodeParameter('decisionMakerMax', i) as number;
					}

					const raw = this.getNodeParameter('items', i) as string;
					const items = raw
						.split(',')
						.map((value) => value.trim())
						.filter((value) => value !== '');

					if (items.length === 0) {
						throw new NodeOperationError(this.getNode(), 'Provide at least one value to look up', {
							itemIndex: i,
						});
					}

					input.items = items;
				}

				// Usage tag stored on the job (Jobs API `metadata`): names the
				// integration and the operation, nothing about the data.
				const body = {
					type,
					input,
					metadata: { source: 'n8n', integration_id: 'n8n-node', workflow_id: operation },
				};

				// An Idempotency-Key makes an n8n retry return the original job
				// instead of starting — and paying for — a second one. Execution ids
				// restart at 1 on every n8n instance, so the key also carries the
				// workflow id and a hash of the body: another instance (or a changed
				// body) never collides with an old job or meets 409.
				const digest = bodyDigest(JSON.stringify(body));
				const workflowId = String(this.getWorkflow().id ?? 'wf');
				const created = await request({
					method: 'POST',
					url: '/jobs',
					headers: {
						'Idempotency-Key': `n8n-${workflowId}-${this.getExecutionId()}-${i}-${digest}`,
					},
					body,
				});

				const jobId = created.job_id as number;

				if (!waitForResult) {
					returnData.push({ json: created, pairedItem: { item: i } });
					continue;
				}

				const timeoutMs = (this.getNodeParameter('timeoutMinutes', i) as number) * 60_000;
				const startedAt = Date.now();
				let status = 'queued';

				let failure = '';

				while (Date.now() - startedAt < timeoutMs) {
					const state = await request({ method: 'GET', url: `/jobs/${jobId}` });
					status = state.status as string;

					if (status === 'succeeded' || status === 'failed') {
						failure = typeof state.error === 'string' ? state.error : '';
						break;
					}

					// Respect the interval the API asks for rather than guessing.
					await sleep(Math.max(1, (state.retry_after as number) ?? 5) * 1000);
				}

				if (status === 'failed') {
					throw new NodeOperationError(this.getNode(), failure ? `Scrupp job ${jobId} failed: ${failure}` : `Scrupp job ${jobId} failed`, {
						itemIndex: i,
					});
				}

				if (status !== 'succeeded') {
					throw new NodeOperationError(
						this.getNode(),
						`Scrupp job ${jobId} did not finish within the timeout. It is still running — fetch it later with its job ID.`,
						{ itemIndex: i },
					);
				}

				const result = await request({ method: 'GET', url: `/jobs/${jobId}/result` });
				const data = (result.data ?? {}) as IDataObject;
				const records = (data.items as IDataObject[]) ?? [];

				if (records.length === 0) {
					returnData.push({ json: { job_id: jobId, total: 0, items: [] }, pairedItem: { item: i } });
					continue;
				}

				// One output item per record: that is what the rest of a workflow
				// wants to map over, not a single blob.
				for (const record of records) {
					returnData.push({ json: record, pairedItem: { item: i } });
				}
			} catch (error) {
				if (this.continueOnFail()) {
					returnData.push({
						json: { error: (error as Error).message },
						pairedItem: { item: i },
					});
					continue;
				}

				if (error instanceof NodeOperationError) {
					throw error;
				}

				throw new NodeApiError(this.getNode(), error as JsonObject, { itemIndex: i });
			}
		}

		return [returnData];
	}
}
