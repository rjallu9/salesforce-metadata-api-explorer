import * as vscode from 'vscode';
const path = require('path');
const os = require('os');
const axios = require('axios');
const xml2js = require('xml2js');
const { exec } = require('child_process');
const fs = require('fs');
import xmlFormatter from 'xml-formatter';

let tmpDirectory = '';
let orgsList: any[] = [];
var orgsListPath = '';
var fsPath = '';
var vsContext: vscode.ExtensionContext;

export function activate(context: vscode.ExtensionContext) {
	const disposable = vscode.commands.registerCommand('salesforce-metadata-api-explorer.build', () => {
			const panel = vscode.window.createWebviewPanel(
				'packageBuilder',
				'Salesforce Metadata API Explorer',
				vscode.ViewColumn.One,
				{ enableScripts: true, retainContextWhenHidden: true }
			);
			const scriptPath = vscode.Uri.file(
				path.join(context.extensionPath, 'out', 'assets/index.js')
			);
			const scriptUri = panel.webview.asWebviewUri(scriptPath);
			const cssPath = vscode.Uri.file(
				path.join(context.extensionPath, 'out', 'assets/index.css')
			);
			const cssUri = panel.webview.asWebviewUri(cssPath);

			panel.webview.html = getWebviewContent(context.extensionPath, scriptUri, cssUri);

			vsContext = context;
			tmpDirectory = context.globalStorageUri.fsPath+"/tmp";
			fsPath = context.globalStorageUri.fsPath;
			orgsListPath = path.join(context.globalStorageUri.fsPath, 'orgsListV3.json');

			panel.webview.onDidReceiveMessage((message) => {
				switch (message.command) {
					case 'getAuthOrgs':	
						if (fs.existsSync(orgsListPath)) {
							orgsList = JSON.parse(fs.readFileSync(orgsListPath, 'utf-8'));
							Promise.all(
								orgsList.map(org =>
									Promise.all([
										vsContext.secrets.get(`sf-access-token-${org.orgId}`),
										vsContext.secrets.get(`sf-refresh-token-${org.orgId}`)
									]).then(([accessToken, refreshToken]) => ({
										...org,
										accessToken,
										refreshToken
									}))
								)
							).then((orgsWithTokens) => {
								orgsList = orgsWithTokens;
								if(!message.refresh) {
									panel.webview.postMessage({ command: 'orgsList', orgs: orgsList});
								}
							});								
						} 
						
						if(message.refresh || !fs.existsSync(orgsListPath)) {
							getAuthOrgs().then((result:any) => {
								panel.webview.postMessage({command: 'orgsList', orgs: orgsList});		
							}).catch((error) => {
								panel.webview.postMessage({ command: 'error', message:`Unable to load authorized orgs. ${error}`});
							});	
						}				
						break;
					case 'validateSession':
						validateSession(message.orgId)
						.then((result:any) => {
							if(result.valid) {								
								panel.webview.postMessage({ command: 'sessionValidated', message: 'Session is valid.'});
							}
						}).catch((error) => {
							panel.webview.postMessage({ command: 'error', message:`Unable to connect to the Org. ${error}` });
						});	
						break;
					case 'operation':
						var org = orgsList.find((org:any) => org.orgId === message.orgId);	
						var requestPath = path.join(context.extensionPath, 'out', 'assets', 'requests', message.operation+'.xml');
						if (fs.existsSync(requestPath)) {
							let xml = fs.readFileSync(requestPath, 'utf-8');
							if(message.operation === 'describeMetadata' || message.operation === 'listMetadata' || message.operation === 'retrieve') {
								xml = xml.replace('API_VERSION', org.apiVersion);
							}
							
							let sample = '';
							var samplePath = path.join(context.extensionPath, 'out', 'assets', 'sample', message.operation+'.xml');
							if (fs.existsSync(samplePath)) {
								sample = fs.readFileSync(samplePath, 'utf-8');
								if(message.operation === 'listMetadata' || message.operation === 'retrieve') {
									sample = sample.replace('API_VERSION', org.apiVersion);
								}
							}	

							panel.webview.postMessage({ command: 'requestXml', xml, sample});
						}	
						break;
					case 'send':
						sendSoapMDRequest(message.orgId, message.request)
						.then((response:any) => {
							let parser = new xml2js.Parser({ explicitArray: false, ignoreAttrs: true });		
							let builder = new xml2js.Builder({ explicitArray: false, ignoreAttrs: true });
							parser.parseString(response, (err:any, result:any) => {
								if (err) {
									panel.webview.postMessage({ command: 'xmlerror' });
								} else {
									const json = JSON.stringify(result, null, 2);
									const xml = builder.buildObject(JSON.parse(json));
									let downloadLink = '';
									if(xml.includes('checkRetrieveStatusResponse')) {
										const res = result['soapenv:Envelope']['soapenv:Body']['checkRetrieveStatusResponse']['result'];
										if(res['done'] === 'true') {
											const buffer = Buffer.from(res['zipFile'], 'base64');
											var now = Date.now();
											if (!fs.existsSync(tmpDirectory+"/"+now)) {
												fs.mkdirSync(tmpDirectory+"/"+now, { recursive: true });
											}
											downloadLink = path.join(tmpDirectory+"/"+now, 'download.zip');
											fs.writeFileSync(downloadLink, buffer);	
										}
									} 
									panel.webview.postMessage({ command: 'responseXml', xml, downloadLink });								
								}	
							});							
						});
						break;
					case 'download':	
						const downloadsPath = path.join(os.homedir(), 'Downloads');
						let zipFilePath = path.join(downloadsPath, 'download.zip');
						let counter = 1;
						while (fs.existsSync(zipFilePath)) {
							zipFilePath = path.join(downloadsPath, 'download('+counter+').zip');
							counter++;
						}	
						fs.copyFileSync(message.downloadLink, zipFilePath);
						const platform = process.platform;
						if (platform === 'win32') {
							exec(`start "" "${downloadsPath}"`);
						} else if (platform === 'darwin') {
							exec(`open "${downloadsPath}"`);
						} else {
							exec(`xdg-open "${downloadsPath}"`);
						}	
						break;
					case 'upload':
						vscode.window.showOpenDialog({
							canSelectFiles: true,
							canSelectMany: false
						}).then((files:any) => {
							if(files?.length === 0) {
								return;
							} else {
								const filePath = files[0].fsPath;
								const base64 = fs.readFileSync(filePath).toString('base64');
								vscode.env.clipboard.writeText(base64)
								.then(() => {
									vscode.window.showInformationMessage('Zip file encoded to base64 and copied to clipboard.');
								});
							}
							
						});
						break;
					case 'format':	
						const formatted = xmlFormatter(message.xml, {
							indentation: '  ',
							collapseContent: true,
							lineSeparator: '\n'
						});
						panel.webview.postMessage({ command: 'formattedXml', type: message.type, xml: formatted });
						break;
					case 'toastMessage':
						vscode.window.showInformationMessage(`${message.message}`);	
						break;
					default:
						console.log('Unknown command:', message.command);
				}
			});

			panel.onDidDispose(() => {
				if (tmpDirectory && fs.existsSync(tmpDirectory)) {
					try {
						fs.rmSync(tmpDirectory, { recursive: true, force: true });
					} catch (err) {
					}
				}
			});
		
	});

	context.subscriptions.push(disposable);
}

function validateSession(orgId:string) {
	var org = orgsList.find((org:any) => org.orgId === orgId);	
	return new Promise((resolve, reject) => {
		sendSoapAPIRequest(orgId, '<urn:getUserInfo/>')
		.then((result:any) => {
			resolve({valid: true});
		}).catch((error:any) => {
			axios({method: 'POST', url: org.instanceUrl+'/services/oauth2/token?client_id=PlatformCLI&grant_type=refresh_token&refresh_token='+org.refreshToken, data: {}, 
					headers: {
						'Content-Type': 'application/x-www-form-urlencoded'
					}
				}
			).then((response:any) => {
				org.accessToken = response.data.access_token;
				return vsContext.secrets.store( `sf-access-token-${org.orgId}`, org.accessToken)
				.then(() => {
					sendSoapAPIRequest(orgId, '<urn:getUserInfo/>')
					.then((result:any) => {
						resolve({valid: true});
					});
				});
			})
			.catch((error:any) => {
				reject(error);
			});
        });;
    });
}

function sendSoapMDRequest(orgId:string, body:string) {
	let org = orgsList.find((org:any) => org.orgId === orgId);
	body = body.replace('SESSION_ID', org.accessToken);
	
	return new Promise((resolve, reject) => {
		axios.post(org.instanceUrl+"/services/Soap/m/"+org.apiVersion, body, { headers: {
					'Content-Type': 'text/xml; charset=utf-8',
					'SOAPAction': 'Update',
				},
			}
		).then((response:any) => {
			resolve(response.data);
		})
		.catch((error:any) => {
			resolve(error.response.data);		
		});
	});
}

function sendSoapAPIRequest(orgId:string, body:string) {
	let org = orgsList.find((org:any) => org.orgId === orgId);
	const parser = new xml2js.Parser({ explicitArray: false, ignoreAttrs: true });	
	let request =  '<soapenv:Envelope xmlns:soapenv="http://schemas.xmlsoap.org/soap/envelope/" xmlns:urn="urn:partner.soap.sforce.com">'+
		'<soapenv:Header><urn:SessionHeader><urn:sessionId>'+org.accessToken+'</urn:sessionId></urn:SessionHeader></soapenv:Header>'+
		'<soapenv:Body>'+body+'</soapenv:Body></soapenv:Envelope>';
	
	return new Promise((resolve, reject) => {
		axios.post(org.instanceUrl+"/services/Soap/u/"+org.apiVersion, request, { headers: {
					'Content-Type': 'text/xml; charset=utf-8',
					'SOAPAction': 'Update',
				},
			}
		).then((response:any) => {
			parser.parseString(response.data, (err:any, result:any) => {
				if (err) {
					vscode.window.showErrorMessage("Error parsing SOAP XML:", err);
					return;
				}		
				resolve(result['soapenv:Envelope']['soapenv:Body']);
			});
		})
		.catch((error:any) => {
			parser.parseString(error.response.data, (err:any, result:any) => {	
				reject(result['soapenv:Envelope']['soapenv:Body']['soapenv:Fault']['faultstring']);
			});		
		});
	});
}

function getAuthOrgs() {
    return new Promise((resolve, reject) => {
        exec('sf org list --json', (error:any, stdout:any, stderr:any) => {
            if (error) {
                reject(`Error: ${error}`);
            } else {
                try {
                    const data = JSON.parse(stdout).result;	
					const orgs = [];
					const orgIds:string[] = [];
					orgs.push(...(data.other || []), ...(data.sandboxes || []), ...(data.nonScratchOrgs || []), ...(data.devHubs || []), ...(data.scratchOrgs || []));
					const newOrgs = orgs.filter((org: any) => {
						const isConnected = org.connectedStatus === 'Connected' || org.status === 'Active';
						const isNew = !orgsList.find((o: any) => o.orgId === org.orgId);
						const isUnique = !orgIds.includes(org.orgId);
						if (isConnected && isNew && isUnique) {
							orgIds.push(org.orgId);
							return true;
						}
						return false;
					});
					if (newOrgs.length === 0) {
						resolve(orgsList);
						return;
					}

					const displayPromises = newOrgs.map((org: any) => {
						return new Promise<void>((res) => {
							exec(`sf org display --target-org ${org.username} --verbose --json`, (err: any, out: any) => {
									if (err) {
										res();
										return;
									}
									try {
										const display = JSON.parse(out).result;
										const sfdxAuthUrl = display.sfdxAuthUrl || '';
										const refreshToken = sfdxAuthUrl.substring(sfdxAuthUrl.indexOf('::') + 2, sfdxAuthUrl.lastIndexOf('@'));
										if (refreshToken) {
											orgsList.push({
												name: `${org.alias}(${org.username})`,
												alias: org.alias,
												orgId: org.orgId,
												instanceUrl: display.instanceUrl,
												apiVersion: display.apiVersion,
												refreshToken,
												accessToken:display.accessToken
											});
										}
									} catch (e) {
									}
									res();
								}
							);
						});
					});
					Promise.all(displayPromises).then(() => {							
						const dir = path.dirname(orgsListPath);
						if (!fs.existsSync(dir)) {
							fs.mkdirSync(dir, { recursive: true });
						}
						Promise.all(
							orgsList.flatMap(org =>
								[
									vsContext.secrets.store( `sf-access-token-${org.orgId}`, org.accessToken),
									vsContext.secrets.store( `sf-refresh-token-${org.orgId}`, org.refreshToken)
								]
							)
						).then(() => {
							const sanitizedOrgs = orgsList.map(org => ({
								name: org.name,
								alias: org.alias,
								orgId: org.orgId,
								instanceUrl: org.instanceUrl,
								apiVersion: org.apiVersion,
							}));
							fs.writeFile(orgsListPath, JSON.stringify(sanitizedOrgs, null, 2), 'utf8', (err:any) => {}); 	
							resolve(orgsList);
						});	
					});
                } catch (parseError:any) {
                    reject(`Parse Error: ${parseError.message}`);
                }
            }
        });
    });
}


function getWebviewContent(basedpath:string, scriptUri:vscode.Uri, cssUri:vscode.Uri) {

	return `<!doctype html>
			<html lang="en">
			<head>
				<meta charset="UTF-8" />
				<meta name="viewport" content="width=device-width, initial-scale=1.0" />
				<title>Salesforce Metadata API Explorer</title>
				<script src="https://code.jquery.com/jquery-3.7.1.min.js"></script>
				<script src="https://code.jquery.com/ui/1.14.1/jquery-ui.min.js"></script>
			</head>
			<body>	
				<div style="margin: 20px;">
					<div style="display:flex;justify-content: space-between;align-items: center;">	
						<h1>Salesforce Metadata API Explorer</h1>		
						<a href="https://github.com/rjallu9/salesforce-metadata-api-explorer/issues" title="Report issue" style="height:25px;">
							<svg width="25px" height="25px" viewBox="0 0 36 36" version="1.1"  preserveAspectRatio="xMidYMid meet" xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink">
								<circle cx="18" cy="18" r="14" fill="#0078d4"/>
								<text x="18" y="20" font-family="Arial" font-size="20" text-anchor="middle" alignment-baseline="middle" fill="white">?</text>
							</svg>
						</a>		
					</div>
					<div style="display:flex;justify-content:space-between;flex-wrap:wrap;">	
						<div style="display:flex;">		
							<div id="org" style="margin-right:5px;display:none;">	
								<label for="text" for="org-field" class="top-label">Org:</label>
								<select type="text" id="org-field" style="height:36px;">
								</select>		
							</div>
							<div>
								<p id="org-refresh" style="margin-bottom:0;margin-top:25px;margin-right:5px;cursor:pointer;display:none;" title="Refresh Orgs">
									<svg width="25" height="25" viewBox="0 0 1024 1024" xmlns="http://www.w3.org/2000/svg">
										<circle cx="512" cy="512" r="512" fill="#0078d4"></circle>
										<path d="M512 281.6c71.221 0 136.396 32.619 179.2 85.526V256h51.2v204.8H537.6v-51.2h121.511c-32.857-47.165-87.235-76.8-147.111-76.8-98.97 0-179.2 80.23-179.2 179.2 0 98.97 80.23 179.2 179.2 179.2v-.02c73.665 0 138.994-44.857 166.176-111.988l47.458 19.216C690.689 684.711 606.7 742.38 512 742.38v.02c-127.246 0-230.4-103.154-230.4-230.4 0-127.246 103.154-230.4 230.4-230.4z" fill="white" fill-rule="nonzero"></path>
									</svg>
								</p>
							</div>
							<div style="margin-left:10px;display:none;" id="operationDiv">
								<label for="text" for="operation-field" class="top-label">Operation:</label>
								<select type="text" id="operation-field" style="height:36px;width:150px;">
									<option value="">Select Operation</option>
									<option value="describeMetadata">Describe Metadata</option>
									<option value="describeValueType">Describe Value Type</option>
									<option value="listMetadata">List Metadata</option>
									<option value="readMetadata">Read Metadata</option>
									<option value="renameMetadata">Rename Metadata</option>
									<option value="createMetadata">Create Metadata</option>
									<option value="updateMetadata">Update Metadata</option>
									<option value="upsertMetadata">Upsert Metadata</option>
									<option value="deleteMetadata">Delete Metadata</option>
									<option value="retrieve">Retrieve</option>
									<option value="checkRetrieveStatus">Check Retrieve Status</option>
									<option value="deploy">Deploy</option>
									<option value="deployRecentValidation">Deploy Recent Validation</option>
									<option value="checkDeployStatus">Check Deploy Status</option>
									<option value="cancelDeploy">Cancel Deploy</option>
								</select>			
							</div>	
							<div style="margin-left:10px;margin-top:21px;display:none;" id="sendDiv">
								<button type="button" style="width:150px;margin-right:10px;display:none;" id="sample">Sample Request</button>
								<button type="button" style="width:100px;" id="send" disabled>Send</button>
							</div>
						</div>
					</div>					
					<p style="color:#f14c4c;margin-bottom:0;margin-top:5px;" id="errors"></p>
					<div class="container">
						<div class="panel">
							<div style="display:flex;justify-content:space-between;align-items:center;">
								<div class="title">Request</div>
								<div>
									<button id="copyRequest" title="Copy" style="border:none;background:none;cursor:pointer;">
										<svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
											<rect x="9" y="9" width="13" height="13" rx="2"></rect>
											<path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9"></path>
										</svg>
									</button>
									<button id="formatRequest" title="Format" style="border:none;background:none;cursor:pointer;">
										<svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
											<polyline points="16 18 22 12 16 6"></polyline>
											<polyline points="8 6 2 12 8 18"></polyline>
										</svg>
									</button>
								</div>		
							</div>					
							<textarea id="requestXml"></textarea>
						</div>
						<div class="panel">
							<div style="display:flex;justify-content:space-between;align-items:center;">
								<div class="title">Response</div>	
								<div>
									<button id="copyResponse" title="Copy" style="border:none;background:none;cursor:pointer;">
										<svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
											<rect x="9" y="9" width="13" height="13" rx="2"></rect>
											<path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9"></path>
										</svg>
									</button>
									<button id="formatResponse" title="Format" style="border:none;background:none;cursor:pointer;">
										<svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
											<polyline points="16 18 22 12 16 6"></polyline>
											<polyline points="8 6 2 12 8 18"></polyline>
										</svg>
									</button>
								</div>
							</div>
							<textarea id="responseXml"></textarea>				
						</div>
					</div>
					<div style="margin-bottom:0;margin-top:5px;display:flex;justify-content:space-between;align-items:center;">
						<div>
							<p>Do not replace the SESSION_ID in the request unless you intend to use a different org. It is linked to the selected authorized org.</p>
							<p id="uploadLink" style="display:none;"><a href="#" id="uploadZip">Click Here</a> to upload zip file and encode it to base64.</p>	
						</div>
						<p id="downloadLink" style="display:none;"><a href="#" id="downloadZip" download="Download.zip">Click Here</a> to download the zip file.</p>	
					</div>	
				</div>
				<div id="spinner" class="spinner">
					<div class="cv-spinner">
						<span class="spinner-circle"></span>
						<p style="margin-left: 5px;" class="spinnerlabel">Initializing</p>
					</div>
				</div>	
			</body>
			<script src=${scriptUri}></script>
			<link rel="stylesheet" href=${cssUri}>
			</html>`;
}

export function deactivate() {
	if (tmpDirectory && fs.existsSync(tmpDirectory)) {
        try {
            fs.rmSync(tmpDirectory, { recursive: true, force: true });
        } catch (err) {
        }
    }

	try {
		fs.readdir(fsPath, (err:any, files:any[]) => {
			files.filter(file => file.endsWith('.json') && file !== 'orgsListV3.json')
				.forEach(file => {
					console.log(file);
					const filePath = path.join(fsPath, file);
					fs.rmSync(filePath);
				});
		});
	} catch (err) {
	}
}

