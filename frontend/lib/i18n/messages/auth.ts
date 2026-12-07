import { defineMessages } from "../define";

/** Sign-in, password reset and password change screens, plus their form validation. */
export const auth = defineMessages({
  en: {
    "auth.tagline": "Supermarket operations, in one place",
    "auth.headline": "Sell faster. Count less. Know your numbers.",
    "auth.highlight.checkout": "Fast checkout with barcode scanning and split payments",
    "auth.highlight.stock": "Live stock across every branch, with expiry tracking",
    "auth.highlight.reports": "Sales, profit and cash reports in your time zone",
    "auth.highlight.security": "Role-based access and a full audit trail",

    "auth.welcomeBack": "Welcome back",
    "auth.signInSubtitle": "Sign in with your email or username to continue.",
    "auth.sessionEnded": "Your session has ended. Please sign in again.",
    "auth.identifier": "Email or username",
    "auth.password": "Password",
    "auth.forgotPassword": "Forgot password?",
    "auth.signIn": "Sign in",
    "auth.signingIn": "Signing in…",
    "auth.demoAccounts": "Demo accounts",
    "auth.signInAs": "Sign in as {role} ({username})",
    "auth.demoHint": "Click a role to sign in. Password for all: {password}",

    "auth.resetTitle": "Reset your password",
    "auth.resetSubtitle": "Enter the email on your account and we'll send you a reset link.",
    "auth.email": "Email",
    "auth.noEmailHint": "Don't have an email on your account? Ask a manager to reset it for you.",
    "auth.sendResetLink": "Send reset link",
    "auth.backToSignIn": "Back to sign in",
    "auth.checkEmail": "Check your email",
    "auth.checkEmailBody":
      "If an account exists for {email}, we've sent a link to reset the password. The link expires soon, so use it shortly.",

    "auth.invalidLinkTitle": "This link isn't valid",
    "auth.invalidLinkBody":
      "The reset link is incomplete. Open it again from your email, or request a new one.",
    "auth.requestNewLink": "Request a new link",
    "auth.passwordUpdated": "Password updated",
    "auth.passwordUpdatedBody":
      "Your password has been changed and you've been signed out everywhere. Sign in with the new password.",
    "auth.chooseNewPassword": "Choose a new password",
    "auth.chooseNewPasswordSubtitle": "You'll be signed out of all devices after the change.",
    "auth.updatePassword": "Update password",

    "auth.changePassword": "Change password",
    "auth.changePasswordSubtitle": "Other devices will be signed out. This one stays signed in.",
    "auth.setOwnPassword": "Set your own password",
    "auth.temporaryPasswordNotice":
      "You signed in with a temporary password. Choose a new one to continue.",
    "auth.temporaryPassword": "Temporary password",
    "auth.currentPassword": "Current password",
    "auth.signOutInstead": "Sign out instead",
    "auth.passwordChanged": "Password changed. Other devices have been signed out.",

    "auth.validation.passwordMin": "Use at least 8 characters",
    "auth.validation.passwordTooLong": "Password is too long (max 72 bytes)",
    "auth.validation.passwordLetter": "Include at least one letter",
    "auth.validation.passwordNumber": "Include at least one number",
    "auth.validation.identifierRequired": "Enter your email or username",
    "auth.validation.tooLong": "That's too long",
    "auth.validation.passwordRequired": "Enter your password",
    "auth.validation.passwordsMismatch": "Passwords don't match",
    "auth.validation.currentPasswordRequired": "Enter your current password",
    "auth.validation.passwordSameAsCurrent": "Choose a password different from the current one",
    "auth.validation.emailInvalid": "Enter a valid email address",
  },
  am: {
    "auth.tagline": "የሱፐርማርኬት ሥራዎች በአንድ ቦታ",
    "auth.headline": "በፍጥነት ይሽጡ። ቆጠራን ይቀንሱ። ቁጥሮችዎን ይወቁ።",
    "auth.highlight.checkout": "በባርኮድ ንባብ እና በተከፋፈለ ክፍያ ፈጣን ሽያጭ",
    "auth.highlight.stock": "በሁሉም ቅርንጫፎች ቀጥታ የክምችት መረጃ፣ ከማብቂያ ቀን ክትትል ጋር",
    "auth.highlight.reports": "የሽያጭ፣ የትርፍ እና የጥሬ ገንዘብ ሪፖርቶች በእርስዎ የሰዓት ሰቅ",
    "auth.highlight.security": "በሚና ላይ የተመሠረተ ፈቃድ እና የተሟላ የኦዲት መዝገብ",

    "auth.welcomeBack": "እንኳን ደህና መጡ",
    "auth.signInSubtitle": "ለመቀጠል በኢሜይልዎ ወይም በተጠቃሚ ስምዎ ይግቡ።",
    "auth.sessionEnded": "ክፍለ ጊዜዎ አብቅቷል። እባክዎ እንደገና ይግቡ።",
    "auth.identifier": "ኢሜይል ወይም የተጠቃሚ ስም",
    "auth.password": "የይለፍ ቃል",
    "auth.forgotPassword": "የይለፍ ቃል ረሱ?",
    "auth.signIn": "ግባ",
    "auth.signingIn": "በመግባት ላይ…",
    "auth.demoAccounts": "የሙከራ መለያዎች",
    "auth.signInAs": "እንደ {role} ({username}) ግባ",
    "auth.demoHint": "ለመግባት አንድ ሚና ይምረጡ። የሁሉም የይለፍ ቃል፦ {password}",

    "auth.resetTitle": "የይለፍ ቃልዎን ዳግም ያስጀምሩ",
    "auth.resetSubtitle": "በመለያዎ ላይ ያለውን ኢሜይል ያስገቡ፤ ዳግም ማስጀመሪያ ሊንክ እንልክልዎታለን።",
    "auth.email": "ኢሜይል",
    "auth.noEmailHint": "መለያዎ ኢሜይል የለውም? ሥራ አስኪያጅ ዳግም እንዲያስጀምርልዎ ይጠይቁ።",
    "auth.sendResetLink": "ዳግም ማስጀመሪያ ሊንክ ላክ",
    "auth.backToSignIn": "ወደ መግቢያ ተመለስ",
    "auth.checkEmail": "ኢሜይልዎን ይመልከቱ",
    "auth.checkEmailBody":
      "ለ{email} መለያ ካለ፣ የይለፍ ቃሉን ዳግም ለማስጀመር ሊንክ ልከናል። ሊንኩ በቅርቡ ጊዜው ስለሚያልፍ ቶሎ ይጠቀሙበት።",

    "auth.invalidLinkTitle": "ይህ ሊንክ ትክክል አይደለም",
    "auth.invalidLinkBody": "የዳግም ማስጀመሪያ ሊንኩ ያልተሟላ ነው። ከኢሜይልዎ እንደገና ይክፈቱት፣ ወይም አዲስ ይጠይቁ።",
    "auth.requestNewLink": "አዲስ ሊንክ ጠይቅ",
    "auth.passwordUpdated": "የይለፍ ቃል ተዘምኗል",
    "auth.passwordUpdatedBody": "የይለፍ ቃልዎ ተቀይሯል፤ ከሁሉም መሣሪያዎችም ወጥተዋል። በአዲሱ የይለፍ ቃል ይግቡ።",
    "auth.chooseNewPassword": "አዲስ የይለፍ ቃል ይምረጡ",
    "auth.chooseNewPasswordSubtitle": "ከለውጡ በኋላ ከሁሉም መሣሪያዎች ይወጣሉ።",
    "auth.updatePassword": "የይለፍ ቃል አዘምን",

    "auth.changePassword": "የይለፍ ቃል ቀይር",
    "auth.changePasswordSubtitle": "ከሌሎች መሣሪያዎች ይወጣሉ፤ በዚህኛው ግን እንደገቡ ይቆያሉ።",
    "auth.setOwnPassword": "የራስዎን የይለፍ ቃል ያዘጋጁ",
    "auth.temporaryPasswordNotice": "በጊዜያዊ የይለፍ ቃል ገብተዋል። ለመቀጠል አዲስ የይለፍ ቃል ይምረጡ።",
    "auth.temporaryPassword": "ጊዜያዊ የይለፍ ቃል",
    "auth.currentPassword": "የአሁኑ የይለፍ ቃል",
    "auth.signOutInstead": "ይልቁንስ ውጣ",
    "auth.passwordChanged": "የይለፍ ቃል ተቀይሯል። ከሌሎች መሣሪያዎች ወጥተዋል።",

    "auth.validation.passwordMin": "ቢያንስ 8 ቁምፊዎች ይጠቀሙ",
    "auth.validation.passwordTooLong": "የይለፍ ቃሉ በጣም ረጅም ነው (ቢበዛ 72 ባይት)",
    "auth.validation.passwordLetter": "ቢያንስ አንድ ፊደል ያካትቱ",
    "auth.validation.passwordNumber": "ቢያንስ አንድ ቁጥር ያካትቱ",
    "auth.validation.identifierRequired": "ኢሜይልዎን ወይም የተጠቃሚ ስምዎን ያስገቡ",
    "auth.validation.tooLong": "ይህ በጣም ረጅም ነው",
    "auth.validation.passwordRequired": "የይለፍ ቃልዎን ያስገቡ",
    "auth.validation.passwordsMismatch": "የይለፍ ቃሎቹ አይመሳሰሉም",
    "auth.validation.currentPasswordRequired": "የአሁኑን የይለፍ ቃልዎን ያስገቡ",
    "auth.validation.passwordSameAsCurrent": "ከአሁኑ የተለየ የይለፍ ቃል ይምረጡ",
    "auth.validation.emailInvalid": "ትክክለኛ የኢሜይል አድራሻ ያስገቡ",
  },
  om: {
    "auth.tagline": "Hojiiwwan suupermaarketii, bakka tokkotti",
    "auth.headline": "Saffisaan gurguraa. Lakkaawwii hir'isaa. Lakkoofsa keessan beekaa.",
    "auth.highlight.checkout":
      "Kaffaltii saffisaa, barkoodii dubbisuu fi kaffaltii qoodamaa wajjin",
    "auth.highlight.stock":
      "Kuusaa yeroo qabatamaa damee hunda keessatti, hordoffii yeroo itti dhumuu wajjin",
    "auth.highlight.reports":
      "Gabaasota gurgurtaa, bu'aa fi maallaqa callaa yeroo naannoo keessaniin",
    "auth.highlight.security": "Hayyama gahee irratti hundaa'e fi galmee odiitii guutuu",

    "auth.welcomeBack": "Baga nagaan deebitan",
    "auth.signInSubtitle": "Itti fufuuf imeelii ykn maqaa fayyadamaa keessaniin seenaa.",
    "auth.sessionEnded": "Yeroon seenumsa keessanii xumurameera. Maaloo irra deebi'aa seenaa.",
    "auth.identifier": "Imeelii ykn maqaa fayyadamaa",
    "auth.password": "Jecha icciitii",
    "auth.forgotPassword": "Jecha icciitii irraanfattanii?",
    "auth.signIn": "Seeni",
    "auth.signingIn": "Seenaa jira…",
    "auth.demoAccounts": "Herrega yaalii",
    "auth.signInAs": "Akka {role} ({username}) tti seeni",
    "auth.demoHint": "Seenuuf gahee tokko cuqaasaa. Jecha icciitii hundaaf: {password}",

    "auth.resetTitle": "Jecha icciitii keessan haaromsaa",
    "auth.resetSubtitle":
      "Imeelii herrega keessan irra jiru galchaa, liinkii haaromsaa isiniif ergina.",
    "auth.email": "Imeelii",
    "auth.noEmailHint":
      "Herregni keessan imeelii hin qabuu? Akka isiniif haaromsu hoji-gaggeessaa gaafadhaa.",
    "auth.sendResetLink": "Liinkii haaromsaa ergi",
    "auth.backToSignIn": "Gara seensaatti deebi'i",
    "auth.checkEmail": "Imeelii keessan ilaalaa",
    "auth.checkEmailBody":
      "Yoo {email}f herregni jiraate, jecha icciitii haaromsuuf liinkii ergineerra. Liinkiin yeroo gabaabaa keessatti ni dhuma, kanaafuu dafaa itti fayyadamaa.",

    "auth.invalidLinkTitle": "Liinkiin kun sirrii miti",
    "auth.invalidLinkBody":
      "Liinkiin haaromsaa guutuu miti. Imeelii keessan irraa irra deebi'aa banaa, ykn haaraa gaafadhaa.",
    "auth.requestNewLink": "Liinkii haaraa gaafadhu",
    "auth.passwordUpdated": "Jechi icciitii haaromfameera",
    "auth.passwordUpdatedBody":
      "Jechi icciitii keessan jijjiirameera, meeshaalee hunda irraas baatanii jirtu. Jecha icciitii haaraan seenaa.",
    "auth.chooseNewPassword": "Jecha icciitii haaraa filadhaa",
    "auth.chooseNewPasswordSubtitle": "Erga jijjiiramee booda meeshaalee hunda irraa ni baatu.",
    "auth.updatePassword": "Jecha icciitii haaromsi",

    "auth.changePassword": "Jecha icciitii jijjiiri",
    "auth.changePasswordSubtitle":
      "Meeshaalee biroo irraa ni baatu. Meeshaa kana irratti garuu seentanii turtu.",
    "auth.setOwnPassword": "Jecha icciitii mataa keessanii qopheessaa",
    "auth.temporaryPasswordNotice":
      "Jecha icciitii yeroodhaan seentaniittu. Itti fufuuf haaraa filadhaa.",
    "auth.temporaryPassword": "Jecha icciitii yeroo",
    "auth.currentPassword": "Jecha icciitii ammaa",
    "auth.signOutInstead": "Kanaa mannaa ba'i",
    "auth.passwordChanged": "Jechi icciitii jijjiirameera. Meeshaalee biroo irraa baataniittu.",

    "auth.validation.passwordMin": "Yoo xiqqaate mallattoo 8 fayyadamaa",
    "auth.validation.passwordTooLong":
      "Jechi icciitii baay'ee dheeraa dha (yoo baay'ate baayitii 72)",
    "auth.validation.passwordLetter": "Yoo xiqqaate qubee tokko galchaa",
    "auth.validation.passwordNumber": "Yoo xiqqaate lakkoofsa tokko galchaa",
    "auth.validation.identifierRequired": "Imeelii ykn maqaa fayyadamaa keessan galchaa",
    "auth.validation.tooLong": "Kun baay'ee dheeraa dha",
    "auth.validation.passwordRequired": "Jecha icciitii keessan galchaa",
    "auth.validation.passwordsMismatch": "Jechoonni icciitii wal hin simne",
    "auth.validation.currentPasswordRequired": "Jecha icciitii ammaa keessan galchaa",
    "auth.validation.passwordSameAsCurrent": "Jecha icciitii kan ammaa irraa adda ta'e filadhaa",
    "auth.validation.emailInvalid": "Teessoo imeelii sirrii galchaa",
  },
});
