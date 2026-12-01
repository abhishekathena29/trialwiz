/**
 * Directory of major cancer-treating hospitals in India — the master hospital list. It is used
 * to suggest a standard hospital name while an account is created or edited (so "RGCIRC", "RGCI
 * Rohini" and "Rajiv Gandhi Cancer Institute & Research Centre" all end up stored as one name),
 * and `utils/siteNormalize.ts` maps registry trial sites onto it, so each hospital appears once,
 * under this name and in this city.
 *
 * `name` is the value saved on the profile. Keep it in the form registries use, and keep anything
 * that isn't the hospital's own name (branch, city) after a comma — the portal's hospital filter
 * only requires the part before the first "(" or "," to match a registry site.
 * `aliases` are abbreviations and other spellings people type; they are only used for searching.
 */
export interface Hospital {
  name: string;
  city: string;
  state: string;
  aliases?: string[];
  /** Other place names registries file this hospital under: its district ("Udupi" for Manipal,
   * "Raigarh" for ACTREC's Kharghar) or locality. Only used to recognise the hospital's own
   * location, never shown. */
  areas?: string[];
  /** Key into `HOSPITAL_GROUPS` for institutions with several real campuses (AIIMS, the Tata
   * Memorial Centre units…). A site named only by the group ("AIIMS", "Tata Memorial Centre") is
   * placed on the member in its city/state. */
  group?: string;
  /** Name of the group member this is a campus of — registries often file it under that name
   * ("AIIMS, New Delhi" for its National Cancer Institute at Jhajjar). */
  campusOf?: string;
}

/** Names that identify an institution with several real campuses but not which one. */
export const HOSPITAL_GROUPS: Record<string, { patterns: string[]; /** Member used when the site gives no usable location. */ fallback?: string }> = {
  aiims: {
    patterns: ['AIIMS', 'All India Institute of Medical Sciences', 'All India Institutes of Medical Sciences'],
    fallback: 'All India Institute of Medical Sciences, New Delhi',
  },
  tmc: {
    patterns: ['Tata Memorial Centre', 'Tata Memorial Hospital', 'Homi Bhabha Cancer Hospital', 'Homi Bhabha Cancer Hospital and Research Centre', 'HBCH', 'HBCHRC', 'HBNI', 'Homi Bhabha National Institute'],
    fallback: 'Tata Memorial Hospital',
  },
  cmc: { patterns: ['Christian Medical College'] },
  kmc: { patterns: ['Kasturba Medical College', 'KMC'] },
  hcg: { patterns: ['HCG', 'HealthCare Global', 'Health Care Global'] },
  nci: { patterns: ['National Cancer Institute'] },
};

const aiims = (city: string, state: string, extra: string[] = [], areas?: string[]): Hospital => ({
  name: `All India Institute of Medical Sciences, ${city}`,
  city,
  state,
  aliases: [`AIIMS ${city}`, ...extra],
  group: 'aiims',
  ...(areas && { areas }),
});

export const HOSPITALS: Hospital[] = [
  // ── Delhi NCR ──
  aiims('New Delhi', 'Delhi', ['AIIMS Delhi', 'Dr. B.R.A. Institute Rotary Cancer Hospital', 'BRA Institute Rotary Cancer Hospital', 'IRCH', 'BRAIRCH', 'BRA IRCH'], ['Ansari Nagar']),
  {
    name: 'National Cancer Institute, All India Institute of Medical Sciences, Jhajjar',
    city: 'Jhajjar',
    state: 'Haryana',
    aliases: ['NCI AIIMS', 'NCI Jhajjar', 'AIIMS Jhajjar', 'National Cancer Institute AIIMS', 'National Cancer Institute All India Institute of Medical Sciences'],
    areas: ['Badsa'],
    group: 'aiims',
    campusOf: 'All India Institute of Medical Sciences, New Delhi',
  },
  { name: 'Rajiv Gandhi Cancer Institute and Research Centre', city: 'Delhi', state: 'Delhi', aliases: ['RGCIRC', 'RGCI', 'Rajiv Gandhi Cancer Hospital', 'RGCI Rohini', 'Rajiv Gandhi Cancer'], areas: ['Rohini'] },
  { name: 'Institute of Liver and Biliary Sciences', city: 'New Delhi', state: 'Delhi', aliases: ['ILBS'] },
  { name: 'Max Super Speciality Hospital, Saket', city: 'New Delhi', state: 'Delhi', aliases: ['Max Saket', 'Max Hospital Saket', 'Max Super Speciality Hospital Devki Devi Foundation'] },
  { name: 'Max Super Speciality Hospital, Shalimar Bagh', city: 'Delhi', state: 'Delhi', aliases: ['Max Shalimar Bagh'] },
  { name: 'Max Super Speciality Hospital, Patparganj', city: 'Delhi', state: 'Delhi', aliases: ['Max Patparganj'] },
  { name: 'Max Super Speciality Hospital, Vaishali', city: 'Ghaziabad', state: 'Uttar Pradesh', aliases: ['Max Vaishali'] },
  { name: 'BLK-Max Super Speciality Hospital', city: 'New Delhi', state: 'Delhi', aliases: ['BLK', 'BLK Max', 'BL Kapur', 'BL Kapur Memorial Hospital'] },
  { name: 'Indraprastha Apollo Hospitals', city: 'New Delhi', state: 'Delhi', aliases: ['Apollo Delhi', 'Apollo Sarita Vihar', 'IAH'] },
  { name: 'Sir Ganga Ram Hospital', city: 'New Delhi', state: 'Delhi', aliases: ['SGRH', 'Ganga Ram'] },
  { name: 'Dharamshila Narayana Superspeciality Hospital', city: 'Delhi', state: 'Delhi', aliases: ['Dharamshila', 'DNSH'] },
  { name: 'Action Cancer Hospital', city: 'Delhi', state: 'Delhi', aliases: ['ACH', 'Action Balaji'] },
  { name: 'Delhi State Cancer Institute', city: 'Delhi', state: 'Delhi', aliases: ['DSCI'] },
  { name: 'Batra Hospital and Medical Research Centre', city: 'New Delhi', state: 'Delhi', aliases: ['Batra Hospital'] },
  { name: 'Fortis Hospital, Shalimar Bagh', city: 'Delhi', state: 'Delhi', aliases: ['Fortis Shalimar Bagh'] },
  { name: 'Manipal Hospital, Dwarka', city: 'New Delhi', state: 'Delhi', aliases: ['Manipal Dwarka'] },
  { name: 'Vardhman Mahavir Medical College and Safdarjung Hospital', city: 'New Delhi', state: 'Delhi', aliases: ['VMMC', 'Safdarjung'] },
  { name: 'Maulana Azad Medical College and Lok Nayak Hospital', city: 'New Delhi', state: 'Delhi', aliases: ['MAMC', 'LNJP', 'Lok Nayak'] },
  { name: 'Dr. Ram Manohar Lohia Hospital', city: 'New Delhi', state: 'Delhi', aliases: ['RML', 'ABVIMS', 'RML Hospital', 'PGIMER Dr RML Hospital'] },
  { name: 'Medanta The Medicity', city: 'Gurugram', state: 'Haryana', aliases: ['Medanta', 'Medicity', 'Medanta Gurgaon'] },
  { name: 'Fortis Memorial Research Institute', city: 'Gurugram', state: 'Haryana', aliases: ['FMRI', 'Fortis Gurgaon'] },
  { name: 'Artemis Hospital', city: 'Gurugram', state: 'Haryana', aliases: ['Artemis Gurgaon'] },
  { name: 'Jaypee Hospital', city: 'Noida', state: 'Uttar Pradesh', aliases: ['Jaypee Noida'] },
  { name: 'Fortis Hospital, Noida', city: 'Noida', state: 'Uttar Pradesh', aliases: ['Fortis Noida'] },

  // ── North ──
  { name: 'Postgraduate Institute of Medical Education and Research', city: 'Chandigarh', state: 'Chandigarh', aliases: ['PGIMER', 'PGI Chandigarh'] },
  { name: 'Homi Bhabha Cancer Hospital and Research Centre, Mullanpur', city: 'New Chandigarh', state: 'Punjab', aliases: ['HBCHRC Mullanpur', 'HBCH Punjab', 'Tata Mullanpur'], areas: ['Mullanpur', 'Mohali'], group: 'tmc' },
  { name: 'Homi Bhabha Cancer Hospital, Sangrur', city: 'Sangrur', state: 'Punjab', aliases: ['HBCH Sangrur', 'Tata Sangrur'], group: 'tmc' },
  { name: 'Dayanand Medical College and Hospital', city: 'Ludhiana', state: 'Punjab', aliases: ['DMCH', 'DMC Ludhiana'] },
  { name: 'Christian Medical College, Ludhiana', city: 'Ludhiana', state: 'Punjab', aliases: ['CMC Ludhiana'], group: 'cmc' },
  aiims('Bathinda', 'Punjab'),
  aiims('Rishikesh', 'Uttarakhand', [], ['Dehradun']),
  aiims('Jammu', 'Jammu and Kashmir'),
  { name: 'Sher-i-Kashmir Institute of Medical Sciences', city: 'Srinagar', state: 'Jammu and Kashmir', aliases: ['SKIMS'] },
  { name: 'Indira Gandhi Medical College', city: 'Shimla', state: 'Himachal Pradesh', aliases: ['IGMC Shimla'] },
  { name: 'Himalayan Institute of Medical Sciences', city: 'Dehradun', state: 'Uttarakhand', aliases: ['HIMS', 'Swami Rama Cancer Hospital', 'Jolly Grant'] },
  { name: 'Sanjay Gandhi Postgraduate Institute of Medical Sciences', city: 'Lucknow', state: 'Uttar Pradesh', aliases: ['SGPGI', 'SGPGIMS', 'PGI Lucknow'] },
  { name: 'Dr. Ram Manohar Lohia Institute of Medical Sciences', city: 'Lucknow', state: 'Uttar Pradesh', aliases: ['RMLIMS', 'Dr RMLIMS'] },
  { name: "King George's Medical University", city: 'Lucknow', state: 'Uttar Pradesh', aliases: ['KGMU', 'KGMC', 'King George Medical College'] },
  { name: 'Kalyan Singh Super Speciality Cancer Institute', city: 'Lucknow', state: 'Uttar Pradesh', aliases: ['KSSSCI'] },
  { name: 'Mahamana Pandit Madan Mohan Malaviya Cancer Centre', city: 'Varanasi', state: 'Uttar Pradesh', aliases: ['MPMMCC', 'Tata Varanasi', 'Mahamana', 'MPMMC'], group: 'tmc' },
  { name: 'Homi Bhabha Cancer Hospital, Varanasi', city: 'Varanasi', state: 'Uttar Pradesh', aliases: ['HBCH Varanasi', 'Lahartara'], group: 'tmc' },
  { name: 'Institute of Medical Sciences, Banaras Hindu University', city: 'Varanasi', state: 'Uttar Pradesh', aliases: ['IMS BHU', 'BHU', 'Sir Sunderlal Hospital', 'Banaras Hindu University'] },
  aiims('Gorakhpur', 'Uttar Pradesh'),
  aiims('Raebareli', 'Uttar Pradesh'),
  { name: 'Bhagwan Mahaveer Cancer Hospital and Research Centre', city: 'Jaipur', state: 'Rajasthan', aliases: ['BMCHRC', 'BMCH'] },
  { name: 'Sawai Man Singh Medical College and Hospital', city: 'Jaipur', state: 'Rajasthan', aliases: ['SMS', 'SMS Jaipur', 'Sawai Man Singh'] },
  { name: 'Mahatma Gandhi Medical College and Hospital', city: 'Jaipur', state: 'Rajasthan', aliases: ['MGMCH', 'MGUMST'] },
  { name: 'Acharya Tulsi Regional Cancer Treatment and Research Institute', city: 'Bikaner', state: 'Rajasthan', aliases: ['ATRCTRI', 'RCC Bikaner'] },
  aiims('Jodhpur', 'Rajasthan'),
  { name: 'Pt. B. D. Sharma Postgraduate Institute of Medical Sciences', city: 'Rohtak', state: 'Haryana', aliases: ['PGIMS Rohtak', 'BD Sharma'] },

  // ── West ──
  // Tata Memorial Centre's units: "Tata Memorial Centre" alone is resolved by location (see HOSPITAL_GROUPS.tmc).
  { name: 'Tata Memorial Hospital', city: 'Mumbai', state: 'Maharashtra', aliases: ['TMH', 'TMC Mumbai', 'Tata Parel'], group: 'tmc' },
  {
    name: 'Advanced Centre for Treatment Research and Education in Cancer (ACTREC)',
    city: 'Navi Mumbai',
    state: 'Maharashtra',
    aliases: ['ACTREC', 'Tata Kharghar', 'Advanced Centre for Treatment Research and Education', 'Advanced Centre of Treatment Research and Education in Cancer'],
    areas: ['Kharghar', 'Panvel'],
    group: 'tmc',
  },
  { name: 'Kokilaben Dhirubhai Ambani Hospital', city: 'Mumbai', state: 'Maharashtra', aliases: ['KDAH', 'Kokilaben'] },
  { name: 'Bhaktivedanta Hospital and Research Institute', city: 'Thane', state: 'Maharashtra', aliases: ['Bhakti Vedanta Hospital', 'Bhaktivedanta'] },
  { name: 'Mumbai Oncocare Centre', city: 'Mumbai', state: 'Maharashtra', aliases: ['MOC', 'Mumbai Onco Care Centre', 'MOC Cancer Care'] },
  { name: 'Sunact Cancer Institute', city: 'Thane', state: 'Maharashtra', aliases: ['Sunact'] },
  { name: 'Jaslok Hospital and Research Centre', city: 'Mumbai', state: 'Maharashtra', aliases: ['Jaslok'] },
  { name: 'P. D. Hinduja Hospital and Medical Research Centre', city: 'Mumbai', state: 'Maharashtra', aliases: ['Hinduja', 'PD Hinduja'] },
  { name: 'Lilavati Hospital and Research Centre', city: 'Mumbai', state: 'Maharashtra', aliases: ['Lilavati'] },
  { name: 'Sir H. N. Reliance Foundation Hospital', city: 'Mumbai', state: 'Maharashtra', aliases: ['HN Reliance', 'Reliance Hospital', 'Reliance Foundation Hospital'] },
  { name: 'Nanavati Max Super Speciality Hospital', city: 'Mumbai', state: 'Maharashtra', aliases: ['Nanavati'] },
  { name: 'Seth G. S. Medical College and KEM Hospital', city: 'Mumbai', state: 'Maharashtra', aliases: ['KEM Mumbai', 'GSMC', 'GS Medical College KEM Hospital', 'KEM Hospital Parel'] },
  { name: 'Lokmanya Tilak Municipal General Hospital', city: 'Mumbai', state: 'Maharashtra', aliases: ['Sion Hospital', 'LTMGH'] },
  { name: 'Fortis Hospital, Mulund', city: 'Mumbai', state: 'Maharashtra', aliases: ['Fortis Mulund'] },
  { name: 'Asian Cancer Institute', city: 'Mumbai', state: 'Maharashtra', aliases: ['ACI Mumbai'] },
  { name: 'Ruby Hall Clinic', city: 'Pune', state: 'Maharashtra', aliases: ['Ruby Hall', 'Grant Medical Foundation'] },
  { name: 'Deenanath Mangeshkar Hospital and Research Centre', city: 'Pune', state: 'Maharashtra', aliases: ['DMH', 'Deenanath', 'Deenanath Mangeshkar'] },
  { name: 'Jehangir Hospital', city: 'Pune', state: 'Maharashtra', aliases: ['Jehangir'] },
  { name: 'Sahyadri Super Speciality Hospital', city: 'Pune', state: 'Maharashtra', aliases: ['Sahyadri', 'Sahyadri Hospital'] },
  { name: 'Prashanti Cancer Care Mission', city: 'Pune', state: 'Maharashtra', aliases: ['PCCM'] },
  { name: 'National Cancer Institute, Nagpur', city: 'Nagpur', state: 'Maharashtra', aliases: ['NCI Nagpur'], group: 'nci' },
  { name: 'Rashtrasant Tukdoji Regional Cancer Hospital', city: 'Nagpur', state: 'Maharashtra', aliases: ['RSTRCH'] },
  aiims('Nagpur', 'Maharashtra'),
  { name: 'HCG Manavata Cancer Centre', city: 'Nashik', state: 'Maharashtra', aliases: ['Manavata', 'Curie Manavata'], group: 'hcg' },
  { name: 'HCG NCHRI Cancer Centre', city: 'Nagpur', state: 'Maharashtra', aliases: ['HCG NCHRI', 'HCG Nagpur'], group: 'hcg' },
  { name: 'Kolhapur Cancer Centre', city: 'Kolhapur', state: 'Maharashtra', aliases: ['Kolhapur Cancer Center'] },
  { name: 'Armed Forces Medical College', city: 'Pune', state: 'Maharashtra', aliases: ['AFMC', 'AFMC Pune'] },
  { name: 'Gujarat Cancer and Research Institute', city: 'Ahmedabad', state: 'Gujarat', aliases: ['GCRI', 'Gujarat Cancer Research Institute'] },
  { name: 'Zydus Hospital', city: 'Ahmedabad', state: 'Gujarat', aliases: ['Zydus Hospitals'] },
  { name: 'HCG Cancer Centre, Ahmedabad', city: 'Ahmedabad', state: 'Gujarat', aliases: ['HCG Ahmedabad', 'HCG Aastha Cancer Centre', 'HCG Aastha'], group: 'hcg' },
  { name: 'HCG Cancer Centre, Vadodara', city: 'Vadodara', state: 'Gujarat', aliases: ['HCG Vadodara'], group: 'hcg' },
  { name: 'Apollo Hospitals International', city: 'Ahmedabad', state: 'Gujarat', aliases: ['Apollo Ahmedabad', 'Apollo Gandhinagar'], areas: ['Gandhinagar', 'Bhat'] },
  { name: 'Marengo CIMS Hospital', city: 'Ahmedabad', state: 'Gujarat', aliases: ['CIMS Hospital', 'CIMS Ahmedabad'] },
  { name: 'Kailash Cancer Hospital and Research Centre', city: 'Vadodara', state: 'Gujarat', aliases: ['KCHRC', 'Goraj'], areas: ['Goraj'] },
  { name: 'Goa Medical College', city: 'Bambolim', state: 'Goa', aliases: ['GMC Goa', 'Goa Medical College and Hospital'], areas: ['Panaji'] },

  // ── Central ──
  aiims('Bhopal', 'Madhya Pradesh'),
  { name: 'Jawaharlal Nehru Cancer Hospital and Research Centre', city: 'Bhopal', state: 'Madhya Pradesh', aliases: ['JNCHRC'] },
  { name: 'Sri Aurobindo Institute of Medical Sciences', city: 'Indore', state: 'Madhya Pradesh', aliases: ['SAIMS'] },
  { name: 'Choithram Hospital and Research Centre', city: 'Indore', state: 'Madhya Pradesh', aliases: ['Choithram'] },
  { name: 'Cancer Hospital and Research Institute, Gwalior', city: 'Gwalior', state: 'Madhya Pradesh', aliases: ['CHRI Gwalior'] },
  aiims('Raipur', 'Chhattisgarh'),
  { name: 'Balco Medical Centre', city: 'Raipur', state: 'Chhattisgarh', aliases: ['BMC Raipur', 'Vedanta Balco'] },

  // ── South ──
  { name: 'Kidwai Memorial Institute of Oncology', city: 'Bengaluru', state: 'Karnataka', aliases: ['KMIO', 'Kidwai'] },
  { name: 'HCG Cancer Centre, Bengaluru', city: 'Bengaluru', state: 'Karnataka', aliases: ['Bangalore Institute of Oncology', 'HCG Bangalore'], group: 'hcg' },
  { name: 'Narayana Health City', city: 'Bengaluru', state: 'Karnataka', aliases: ['Mazumdar Shaw Medical Center', 'Majumdar Shaw', 'MSMC', 'Narayana Hrudayalaya'] },
  { name: 'National Institute of Mental Health and Neurosciences', city: 'Bengaluru', state: 'Karnataka', aliases: ['NIMHANS', 'National Institute of Mental Health and Neuro Sciences'] },
  { name: 'M. S. Ramaiah Medical College and Hospital', city: 'Bengaluru', state: 'Karnataka', aliases: ['MS Ramaiah', 'Ramaiah Medical College'] },
  { name: 'Bangalore Medical College and Research Institute (Victoria Hospital)', city: 'Bengaluru', state: 'Karnataka', aliases: ['BMCRI', 'Bangalore Medical College', 'Victoria Hospital Bangalore'] },
  { name: "St. John's Medical College Hospital", city: 'Bengaluru', state: 'Karnataka', aliases: ['St Johns', 'SJMCH', 'St Johns Medical College'] },
  { name: 'Manipal Hospital, Old Airport Road', city: 'Bengaluru', state: 'Karnataka', aliases: ['Manipal Bangalore', 'Manipal Comprehensive Cancer Centre'] },
  { name: 'Sri Shankara Cancer Hospital and Research Centre', city: 'Bengaluru', state: 'Karnataka', aliases: ['Shankara Cancer'] },
  { name: 'Cytecare Cancer Hospitals', city: 'Bengaluru', state: 'Karnataka', aliases: ['Cytecare'] },
  { name: 'Aster CMI Hospital', city: 'Bengaluru', state: 'Karnataka', aliases: ['Aster CMI'] },
  { name: 'Spandana Oncology Centre', city: 'Bengaluru', state: 'Karnataka', aliases: ['Spandana Oncology'] },
  { name: 'Fortis Hospital, Bannerghatta Road', city: 'Bengaluru', state: 'Karnataka', aliases: ['Fortis Bangalore'] },
  { name: 'Kasturba Medical College and Hospital, Manipal', city: 'Manipal', state: 'Karnataka', aliases: ['KMC Manipal', 'Kasturba Hospital', 'Kasturba Medical College Manipal'], areas: ['Udupi'], group: 'kmc' },
  { name: 'Kasturba Medical College, Mangaluru', city: 'Mangaluru', state: 'Karnataka', aliases: ['KMC Mangalore', 'Kasturba Medical College Mangalore'], group: 'kmc' },
  { name: 'Father Muller Medical College Hospital', city: 'Mangaluru', state: 'Karnataka', aliases: ['Father Muller', 'Fr Muller', 'Father Muller Medical College'] },
  { name: 'JSS Hospital', city: 'Mysuru', state: 'Karnataka', aliases: ['JSS Mysore'] },
  { name: 'K. R. Hospital, Mysore Medical College and Research Institute', city: 'Mysuru', state: 'Karnataka', aliases: ['KR Hospital', 'Mysore Medical College'] },
  { name: 'KLES Dr. Prabhakar Kore Hospital and Medical Research Centre', city: 'Belagavi', state: 'Karnataka', aliases: ['KLE Belgaum', 'KLES', 'Prabhakar Kore'] },
  { name: 'Adyar Cancer Institute (WIA)', city: 'Chennai', state: 'Tamil Nadu', aliases: ['Cancer Institute WIA', 'CI WIA', 'Adyar Cancer Institute'] },
  { name: 'Apollo Proton Cancer Centre', city: 'Chennai', state: 'Tamil Nadu', aliases: ['APCC', 'Apollo Proton'] },
  { name: 'Apollo Hospitals, Greams Road', city: 'Chennai', state: 'Tamil Nadu', aliases: ['Apollo Chennai', 'Apollo Cancer Centre Chennai'] },
  { name: 'MIOT International', city: 'Chennai', state: 'Tamil Nadu', aliases: ['MIOT'] },
  { name: 'Sri Ramachandra Institute of Higher Education and Research', city: 'Chennai', state: 'Tamil Nadu', aliases: ['SRIHER', 'SRMC', 'Sri Ramachandra Medical Centre', 'Sri Ramachandra'], areas: ['Porur'] },
  { name: 'Madras Medical College and Rajiv Gandhi Government General Hospital', city: 'Chennai', state: 'Tamil Nadu', aliases: ['MMC', 'RGGGH', 'Government General Hospital Chennai'] },
  { name: 'Dr. Kamakshi Memorial Hospital', city: 'Chennai', state: 'Tamil Nadu', aliases: ['Kamakshi'] },
  { name: 'Christian Medical College, Vellore', city: 'Vellore', state: 'Tamil Nadu', aliases: ['CMC Vellore'], group: 'cmc' },
  { name: 'Kovai Medical Center and Hospital', city: 'Coimbatore', state: 'Tamil Nadu', aliases: ['KMCH', 'Kovai Medical Center'] },
  { name: 'PSG Hospitals', city: 'Coimbatore', state: 'Tamil Nadu', aliases: ['PSG', 'PSGIMSR'] },
  { name: 'Sri Ramakrishna Hospital', city: 'Coimbatore', state: 'Tamil Nadu', aliases: ['SRH Coimbatore'] },
  { name: 'Meenakshi Mission Hospital and Research Centre', city: 'Madurai', state: 'Tamil Nadu', aliases: ['MMHRC', 'Meenakshi Mission'] },
  { name: 'Erode Cancer Centre', city: 'Erode', state: 'Tamil Nadu', aliases: ['Erode Cancer Care Centre'] },
  { name: 'Jawaharlal Institute of Postgraduate Medical Education and Research', city: 'Puducherry', state: 'Puducherry', aliases: ['JIPMER'], areas: ['Gorimedu', 'Dhanvantari Nagar'] },
  { name: 'Basavatarakam Indo American Cancer Hospital and Research Institute', city: 'Hyderabad', state: 'Telangana', aliases: ['BIACH', 'BIACHRI', 'Indo American', 'Indo American Cancer'] },
  { name: 'MNJ Institute of Oncology and Regional Cancer Centre', city: 'Hyderabad', state: 'Telangana', aliases: ['MNJIO', 'MNJ', 'MNJ Institute of Oncology'] },
  { name: "Nizam's Institute of Medical Sciences", city: 'Hyderabad', state: 'Telangana', aliases: ['NIMS'] },
  { name: 'Apollo Hospitals, Jubilee Hills', city: 'Hyderabad', state: 'Telangana', aliases: ['Apollo Hyderabad', 'Apollo Cancer Institute Hyderabad'] },
  { name: 'American Oncology Institute', city: 'Hyderabad', state: 'Telangana', aliases: ['AOI'] },
  { name: 'Yashoda Hospitals', city: 'Hyderabad', state: 'Telangana', aliases: ['Yashoda'], areas: ['Secunderabad'] },
  { name: 'Krishna Institute of Medical Sciences', city: 'Secunderabad', state: 'Telangana', aliases: ['KIMS Hyderabad', 'KIMS Secunderabad'] },
  { name: 'AIG Hospitals', city: 'Hyderabad', state: 'Telangana', aliases: ['Asian Institute of Gastroenterology', 'AIG'], areas: ['Gachibowli'] },
  { name: 'Omega Hospitals', city: 'Hyderabad', state: 'Telangana', aliases: ['Omega'] },
  aiims('Bibinagar', 'Telangana'),
  { name: 'Homi Bhabha Cancer Hospital and Research Centre, Visakhapatnam', city: 'Visakhapatnam', state: 'Andhra Pradesh', aliases: ['HBCHRC Vizag', 'Tata Vizag'], group: 'tmc' },
  { name: 'HCG City Cancer Centre', city: 'Vijayawada', state: 'Andhra Pradesh', aliases: ['HCG Vijayawada', 'City Cancer Centre Vijayawada'], group: 'hcg' },
  { name: 'King George Hospital', city: 'Visakhapatnam', state: 'Andhra Pradesh', aliases: ['KGH Visakhapatnam'] },
  { name: 'Mahatma Gandhi Cancer Hospital and Research Institute', city: 'Visakhapatnam', state: 'Andhra Pradesh', aliases: ['MGCHRI'] },
  { name: 'Sri Venkateswara Institute of Medical Sciences', city: 'Tirupati', state: 'Andhra Pradesh', aliases: ['SVIMS'] },
  aiims('Mangalagiri', 'Andhra Pradesh'),
  { name: 'Regional Cancer Centre, Thiruvananthapuram', city: 'Thiruvananthapuram', state: 'Kerala', aliases: ['RCC Trivandrum', 'RCC Thiruvananthapuram', 'Regional Cancer Centre Trivandrum', 'Regional Cancer Centre Thiruvananthapuram'] },
  { name: 'Sree Chitra Tirunal Institute for Medical Sciences and Technology', city: 'Thiruvananthapuram', state: 'Kerala', aliases: ['SCTIMST', 'Sri Chitra Tirunal'] },
  { name: 'Amrita Institute of Medical Sciences', city: 'Kochi', state: 'Kerala', aliases: ['Amrita Hospital', 'AIMS Kochi', 'Amrita Institute'] },
  { name: 'Aster Medcity', city: 'Kochi', state: 'Kerala', aliases: ['Aster Kochi'] },
  { name: 'VPS Lakeshore Hospital', city: 'Kochi', state: 'Kerala', aliases: ['Lakeshore'] },
  { name: 'Cochin Cancer Research Centre', city: 'Kochi', state: 'Kerala', aliases: ['CCRC'] },
  { name: 'Malabar Cancer Centre', city: 'Thalassery', state: 'Kerala', aliases: ['MCC'], areas: ['Kannur'] },
  { name: 'MVR Cancer Centre and Research Institute', city: 'Kozhikode', state: 'Kerala', aliases: ['MVR Cancer Centre'] },
  { name: 'Caritas Hospital', city: 'Kottayam', state: 'Kerala', aliases: ['Caritas Hospital and Institute of Health Sciences'] },

  // ── East & North-East ──
  { name: 'Tata Medical Center', city: 'Kolkata', state: 'West Bengal', aliases: ['TMC Kolkata', 'Tata Kolkata'], areas: ['New Town', 'Rajarhat'] },
  { name: 'Chittaranjan National Cancer Institute', city: 'Kolkata', state: 'West Bengal', aliases: ['CNCI'], areas: ['New Town'] },
  { name: 'Netaji Subhas Chandra Bose Cancer Hospital', city: 'Kolkata', state: 'West Bengal', aliases: ['NSCBCH', 'Netaji Subhas Chandra Bose Cancer Research Institute'] },
  { name: 'Nil Ratan Sircar Medical College and Hospital', city: 'Kolkata', state: 'West Bengal', aliases: ['NRS Medical College', 'NRSMCH'] },
  { name: 'B. P. Poddar Hospital and Medical Research', city: 'Kolkata', state: 'West Bengal', aliases: ['BP Poddar Hospital'] },
  { name: 'Saroj Gupta Cancer Centre and Research Institute', city: 'Kolkata', state: 'West Bengal', aliases: ['SGCCRI', 'Thakurpukur', 'Saroj Gupta Cancer'] },
  { name: 'Apollo Multispeciality Hospitals, Kolkata', city: 'Kolkata', state: 'West Bengal', aliases: ['Apollo Gleneagles', 'Apollo Kolkata', 'Apollo Multispeciality Hospitals Kolkata'] },
  { name: 'Narayana Superspeciality Hospital, Howrah', city: 'Howrah', state: 'West Bengal', aliases: ['Narayana Howrah', 'Narayana Superspeciality Hospital Howrah'] },
  { name: 'Institute of Post Graduate Medical Education and Research', city: 'Kolkata', state: 'West Bengal', aliases: ['IPGMER', 'SSKM'] },
  aiims('Kalyani', 'West Bengal'),
  { name: 'Acharya Harihar Post Graduate Institute of Cancer', city: 'Cuttack', state: 'Odisha', aliases: ['AHPGIC', 'AHRCC'] },
  { name: 'Kalinga Institute of Medical Sciences', city: 'Bhubaneswar', state: 'Odisha', aliases: ['KIMS Bhubaneswar'] },
  { name: 'IMS and SUM Hospital', city: 'Bhubaneswar', state: 'Odisha', aliases: ['SUM Hospital', 'Institute of Medical Sciences and SUM Hospital'] },
  aiims('Bhubaneswar', 'Odisha', ['AIIMS BBSR', 'AIIMS Bhubaneshwar'], ['Khordha']),
  aiims('Patna', 'Bihar'),
  { name: 'Mahavir Cancer Sansthan', city: 'Patna', state: 'Bihar', aliases: ['MCS', 'Mahavir Cancer'] },
  { name: 'Indira Gandhi Institute of Medical Sciences', city: 'Patna', state: 'Bihar', aliases: ['IGIMS'] },
  { name: 'Homi Bhabha Cancer Hospital and Research Centre, Muzaffarpur', city: 'Muzaffarpur', state: 'Bihar', aliases: ['HBCHRC Muzaffarpur', 'Tata Muzaffarpur'], group: 'tmc' },
  { name: 'Rajendra Institute of Medical Sciences', city: 'Ranchi', state: 'Jharkhand', aliases: ['RIMS'] },
  { name: 'Tata Main Hospital', city: 'Jamshedpur', state: 'Jharkhand', aliases: ['TMH Jamshedpur'] },
  aiims('Deoghar', 'Jharkhand'),
  { name: 'Dr. B. Borooah Cancer Institute', city: 'Guwahati', state: 'Assam', aliases: ['BBCI', 'Bhubaneswar Borooah Cancer Institute', 'B Borooah Cancer Institute'], group: 'tmc' },
  { name: 'Gauhati Medical College and Hospital', city: 'Guwahati', state: 'Assam', aliases: ['GMCH Guwahati'] },
  aiims('Guwahati', 'Assam'),
  { name: 'Cachar Cancer Hospital and Research Centre', city: 'Silchar', state: 'Assam', aliases: ['CCHRC'] },
];

/** Lower-case words, punctuation dropped: "P. D. Hinduja" → ["p", "d", "hinduja"]. */
function tokens(s: string): string[] {
  return s
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter(Boolean);
}

const compact = (s: string) => tokens(s).join('');

interface Indexed {
  h: Hospital;
  words: string[];
  /** Name and aliases with spaces/punctuation removed — "aiimsjodhpur", "rgcirc". */
  keys: string[];
}

const INDEX: Indexed[] = HOSPITALS.map((h) => ({
  h,
  words: [...new Set(tokens([h.name, ...(h.aliases ?? []), h.city, h.state].join(' ')))],
  keys: [h.name, ...(h.aliases ?? [])].map(compact),
}));

/**
 * Hospitals matching what has been typed, best first. Every typed word must start a word of the
 * hospital's name, aliases, city or state ("aiims jod", "tata kol"), or the whole entry must start
 * an abbreviation ("rgci" → RGCIRC).
 */
export function suggestHospitals(query: string, limit = 8): Hospital[] {
  const q = tokens(query);
  if (q.length === 0) return [];
  const qc = q.join('');
  const scored: { h: Hospital; score: number; order: number }[] = [];
  INDEX.forEach((it, order) => {
    let score = 0;
    if (it.keys.some((k) => k === qc)) score = 5;
    else if (it.keys[0].startsWith(qc)) score = 4; // the standard name itself
    else if (it.keys.some((k) => k.startsWith(qc))) score = 3; // an alias
    else if (q.every((t) => it.words.some((w) => w.startsWith(t)))) score = q.length > 1 ? 2 : 1;
    if (score > 0) scored.push({ h: it.h, score, order });
  });
  // Ties keep directory order, which lists the major centres of each region first.
  return scored
    .sort((a, b) => b.score - a.score || a.order - b.order)
    .slice(0, limit)
    .map((s) => s.h);
}

/** The directory entry whose name or an alias is exactly what was typed ("rgcirc", "AIIMS Jodhpur"). */
export function exactHospital(value: string): Hospital | undefined {
  const v = compact(value);
  if (!v) return undefined;
  const hits = INDEX.filter((it) => it.keys.includes(v));
  return hits.length === 1 ? hits[0].h : undefined;
}
