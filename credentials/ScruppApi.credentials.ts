import type {
	IAuthenticateGeneric,
	ICredentialTestRequest,
	ICredentialType,
	INodeProperties,
} from 'n8n-workflow';

export class ScruppApi implements ICredentialType {
	name = 'scruppApi';

	displayName = 'Scrupp API';

	documentationUrl = 'https://scrupp.com/docs/auth';

	properties: INodeProperties[] = [
		{
			displayName: 'API Key',
			name: 'apiKey',
			type: 'string',
			typeOptions: { password: true },
			default: '',
			required: true,
			description: 'Create one in Scrupp under Settings → API Keys',
		},
	];

	authenticate: IAuthenticateGeneric = {
		type: 'generic',
		properties: {
			headers: {
				Authorization: '=Bearer {{$credentials.apiKey}}',
			},
		},
	};

	// /ping costs nothing and answers immediately, so "Test" is a real check
	// rather than a charged call.
	test: ICredentialTestRequest = {
		request: {
			baseURL: 'https://api.scrupp.com/api/v1',
			url: '/ping',
		},
	};
}
