<div class="container content">
    <div class="container-centering">
        <div id="login" class="panel panel-default block-center-sm">
            <div class="panel-body">
                <p data-state="busy" role="status">{{translate 'iouSignInBusy'}}</p>
                <div data-state="refused" class="hidden" role="alert">
                    <h4>{{translate 'iouSignInRefusedTitle'}}</h4>
                    <p>{{translate 'iouSignInRefused'}}</p>
                    <p><a href="./">{{translate 'iouSignInOtherAccount'}}</a></p>
                    <p><a href="{{homeUrl}}">{{translate 'iouSignInBack'}}</a></p>
                </div>
                <div data-state="failed" class="hidden" role="alert">
                    <h4>{{translate 'iouSignInFailedTitle'}}</h4>
                    <p>{{translate 'iouSignInFailed'}}</p>
                    <p><a href="./">{{translate 'iouSignInRetry'}}</a></p>
                    <p><a href="{{homeUrl}}">{{translate 'iouSignInBack'}}</a></p>
                </div>
            </div>
        </div>
    </div>
</div>
<footer>{{{footer}}}</footer>
