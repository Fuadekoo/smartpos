package com.smartpos.tap

import android.content.Intent
import android.os.Bundle
import android.view.WindowManager
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.viewModels
import androidx.lifecycle.lifecycleScope
import com.smartpos.tap.ui.TapScreens
import kotlinx.coroutines.launch

class MainActivity : ComponentActivity() {
    private val vm: TapViewModel by viewModels()

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        // No screenshots or recent-apps previews of payment screens.
        window.setFlags(WindowManager.LayoutParams.FLAG_SECURE, WindowManager.LayoutParams.FLAG_SECURE)
        setContent { TapScreens(vm, this) }

        // The Visa SDK uses startActivityForResult / onActivityResult (per its guide).
        lifecycleScope.launch {
            vm.launchRequests.collect { request ->
                @Suppress("DEPRECATION")
                startActivityForResult(request.intent, request.requestCode)
            }
        }
    }

    @Deprecated("The Visa Tap to Pay SDK reports results through onActivityResult")
    override fun onActivityResult(requestCode: Int, resultCode: Int, data: Intent?) {
        @Suppress("DEPRECATION")
        super.onActivityResult(requestCode, resultCode, data)
        val reader = vm.reader
        reader?.parseEnrollment(requestCode, resultCode, data)?.let {
            vm.onEnrollmentResult(it)
            return
        }
        if (reader == null || requestCode == reader.chargeRequestCode) {
            vm.onChargeResult(resultCode, data)
        }
    }
}
