$(document).ready(function () {
    const vscode = acquireVsCodeApi();
        
    const loadOrgs = () => {
        vscode.postMessage({ command: 'getAuthOrgs', refresh:false });
    };

    loadOrgs();

    let orgs = []; 
    let sampleRequest = '';  

    window.addEventListener('message', (event) => {
        if(event.data.command === 'orgsList') {
            orgs = event.data.orgs;
            $("#org").show();
            $("#org-refresh").show();
            $("#spinner").hide();
            showOrgs();
        } else if(event.data.command === 'sessionValidated') {
            $("#spinner").hide();
            $("#operationDiv").show();
            $("#sendDiv").show();      
        } else if(event.data.command === 'requestXml') {
            $("#requestXml").val(event.data.xml); 
            $("#responseXml").val(''); 
            $("#send").prop('disabled', false);
            sampleRequest = event.data.sample;  
            if(sampleRequest !== '') {
                $("#sample").show();
            } else {
                $("#sample").hide();
            }   
        } else if(event.data.command === 'responseXml') {
            $("#spinner").hide();
            $("#responseXml").val(event.data.xml);    
            if(event.data.downloadLink) {
                $("#downloadLink").show();
                $("#downloadZip").attr("href", event.data.downloadLink);
            } else {
                $("#downloadLink").hide();
            }   
        } else if(event.data.command === 'formattedXml') {
            if(event.data.type === 'request') {
                $("#requestXml").val(event.data.xml);
            } else if(event.data.type === 'response') {
                $("#responseXml").val(event.data.xml);
            }
        } else if(event.data.command === 'loading') {
            $(".spinnerlabel").text(event.data.message);       
        } else if(event.data.command === 'error') {
            $("#errors").text(event.data.message);   
            $("#spinner").hide();
        } else if(event.data.command === 'hidespinner') {
            $("#spinner").hide();
        } 
    });

    function showOrgs() {
        $('#org-field').empty();
        $('#org-field').append($("<option>").val('').text(''));
        orgs.forEach(org => {
            $('#org-field').append($("<option>").val(org.orgId).text(org.name));
        });
    } 

    $('#org-field').on("change", function(e){     
        $("#operationDiv").hide();
        $("#sendDiv").hide();        
        $("#requestXml").val('');  
        $("#responseXml").val('');  
        $("#sample").hide();
        $("#send").prop('disabled', true);
        $("#operation-field").val('');
        $("#downloadLink").hide();
        $("#uploadLink").hide();
        if($(this).val() !== '') {
            vscode.postMessage({ command: 'validateSession', orgId: $(this).val() });
            $("#spinner").show();   
            $(".spinnerlabel").text("Loading");
        }
    });

    $("#org-refresh").on('click', function (e) {
        vscode.postMessage({ command: 'getAuthOrgs', refresh:true});
        $("#spinner").show();   
        $(".spinnerlabel").text("Refreshing Orgs");
    });

    $('#operation-field').on("change", function(e){    
        $("#downloadLink").hide();
        $("#uploadLink").hide();
        if($(this).val() !== '') {
            vscode.postMessage({ command: 'operation', orgId: $("#org-field").val(), operation:$(this).val() });
            if($(this).val() === 'deploy') {
                $("#uploadLink").show();
            } 
        } else {
            $("#requestXml").val('');
            $("#responseXml").val('');
            $("#send").prop('disabled', true);
        }
    });

    $("#send").on('click', function (e) {
        vscode.postMessage({ command: 'send', orgId: $("#org-field").val(), request: $("#requestXml").val() });
        $("#spinner").show();   
        $(".spinnerlabel").text("Sending Request");
    });

    $("#sample").on('click', function (e) {
        $("#requestXml").val(sampleRequest);
    });

    $("#downloadZip").on('click', function (e) {    
        vscode.postMessage({ command: 'download', downloadLink: $("#downloadZip").attr("href") });
    });

    $("#uploadZip").on('click', function (e) {    
        vscode.postMessage({ command: 'upload' });
    });

    $("#formatRequest").on('click', function() {
        const xml = $("#requestXml").val();
        if(xml.trim() === '') {
            return;
        } else {
            vscode.postMessage({ command: 'format', type: 'request', xml });
        }
    });

    $("#formatResponse").on('click', function() {
        const xml = $("#responseXml").val();
        if(xml.trim() === '') {
            return;
        } else {
            vscode.postMessage({ command: 'format', type: 'response', xml });
        }
    });

    $("#copyRequest").on('click', function() {
        const xml = $("#requestXml").val();
        if(xml.trim() !== '') {
            navigator.clipboard.writeText(xml);
            vscode.postMessage({ command: 'toastMessage', message: 'Request copied to clipboard'});
        }
    });

    $("#copyResponse").on('click', function() {
        const xml = $("#responseXml").val();
        if(xml.trim() !== '') {
            navigator.clipboard.writeText(xml);
            vscode.postMessage({ command: 'toastMessage', message: 'Response copied to clipboard'});
        }
    });
});

